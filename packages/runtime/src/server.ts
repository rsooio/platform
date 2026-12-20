import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { serve } from '@hono/node-server';
import { Store } from './store.ts';
import { Db } from './db.ts';
import { ModuleSystem } from './modules.ts';
import { CronRunner } from './cron.ts';
import { compileClientCode } from './compile.ts';
import { ensureApps, seedDb, seedStore } from './seed.ts';
import { PlatformError, errorMessage, errorStatus, toJsonSafe } from './types.ts';
import type { PlatformRecord, RecordType } from './types.ts';

export interface RuntimeOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  clientDist?: string;
  adminDist?: string;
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

function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const patternSegs = pattern.split('/').filter(Boolean);
  const pathSegs = pathname.split('/').filter(Boolean);
  if (patternSegs.length !== pathSegs.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patternSegs.length; i += 1) {
    const expected = patternSegs[i];
    let actual: string;
    try {
      actual = decodeURIComponent(pathSegs[i]);
    } catch {
      actual = pathSegs[i];
    }
    if (expected.startsWith(':')) {
      if (!actual) return null;
      params[expected.slice(1)] = actual;
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

export async function startRuntime(options: RuntimeOptions = {}) {
  const port = options.port ?? Number(process.env.PORT || 3000);
  const host = options.host ?? process.env.HOST ?? '127.0.0.1';
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.resolve(import.meta.dirname, '../../../data');
  const clientDist = options.clientDist ?? path.resolve(import.meta.dirname, '../../client/dist');
  const adminDist = options.adminDist ?? path.resolve(import.meta.dirname, '../../admin/dist');

  const store = new Store(path.join(dataDir, 'store.json'));
  if (store.list().length === 0) seedStore(store);
  ensureApps(store);
  const db = new Db(path.join(dataDir, 'db.json'), store);
  seedDb(db);

  const modules = new ModuleSystem(store, db);
  const cronRunner = new CronRunner(store, modules, db);

  const callModule = (moduleFile: string, handler: string, ctx: Record<string, any>): Promise<any> =>
    modules.createSession().invoke(moduleFile, handler, ctx);

  const getAppRecord = (appKey: string): PlatformRecord => {
    const rec = store.find('app', appKey);
    if (!rec) throw new PlatformError(404, `应用不存在: ${appKey}`);
    return rec;
  };

  const compileCode = async (prefix: string, rec: PlatformRecord) => {
    const compiled = await compileClientCode(`${prefix}:${rec.id}`, rec.code, rec.updatedAt);
    return {
      code: rec.code,
      compiled: compiled.code,
      ...(compiled.error ? { error: compiled.error } : {}),
    };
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
    return c.json({ records: store.list(type || undefined) });
  });

  app.post('/__platform/data', async (c) => {
    const input = await readBodyOptional(c);
    if (!input || typeof input !== 'object') throw new PlatformError(400, '请求体格式错误');
    const record = store.save(input as any);
    return c.json({ record });
  });

  app.delete('/__platform/data/:id', (c) => {
    const removed = store.remove(c.req.param('id'));
    if (removed.type === 'model') db.drop(removed.appKey || '', removed.name);
    return c.json({ ok: true });
  });

  // ---------- 完整配置包（供外部运行时按 appKey 获取） ----------
  const appMeta = (rec: PlatformRecord) => ({
    key: rec.name,
    title: String(rec.config?.title ?? ''),
    dependencies: Array.isArray(rec.config?.dependencies) ? (rec.config.dependencies as string[]) : [],
  });

  const buildAppPackage = async (appRec: PlatformRecord) => {
    const byName = (a: PlatformRecord, b: PlatformRecord) => a.name.localeCompare(b.name);

    const frontends: Array<Record<string, unknown>> = [];
    for (const fe of store
      .list('frontend')
      .filter((rec) => rec.appKey === appRec.name)
      .sort(byName)) {
      const pages = await Promise.all(
        store
          .list('page')
          .filter((rec) => rec.appKey === appRec.name && rec.frontend === fe.name)
          .sort(byName)
          .map(async (rec) => ({
            id: rec.id,
            name: rec.name,
            config: rec.config,
            ...(await compileCode('page', rec)),
          })),
      );
      frontends.push({
        key: fe.name,
        name: fe.name,
        title: String(fe.config?.title ?? ''),
        pages,
      });
    }

    const endpoints = await Promise.all(
      store
        .list('endpoint')
        .filter((rec) => rec.appKey === appRec.name)
        .sort(byName)
        .map(async (rec) => ({
          id: rec.id,
          name: rec.name,
          config: rec.config,
          ...(await compileCode('endpoint', rec)),
        })),
    );
    const crons = await Promise.all(
      store
        .list('cron')
        .filter((rec) => rec.appKey === appRec.name)
        .sort(byName)
        .map(async (rec) => ({
          id: rec.id,
          name: rec.name,
          config: rec.config,
          ...(await compileCode('cron', rec)),
        })),
    );
    const models = store
      .list('model')
      .filter((rec) => rec.appKey === appRec.name)
      .sort(byName)
      .map((rec) => ({ id: rec.id, name: rec.name, config: rec.config }));

    return { app: appMeta(appRec), frontends, endpoints, crons, models };
  };

  app.get('/__platform/config/:appKey', async (c) => {
    const appRec = getAppRecord(c.req.param('appKey'));
    const own = await buildAppPackage(appRec);
    const modules = await Promise.all(
      store
        .list('module')
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(async (rec) => ({ name: rec.name, ...(await compileCode('module', rec)) })),
    );

    const seen = new Set<string>();
    const queue = [...own.app.dependencies];
    const dependencies: Array<Record<string, unknown>> = [];
    while (queue.length > 0) {
      const depKey = queue.shift() as string;
      if (seen.has(depKey)) continue;
      seen.add(depKey);
      const dep = store.find('app', depKey);
      if (!dep) continue;
      const pack = await buildAppPackage(dep);
      dependencies.push({
        app: pack.app,
        endpoints: pack.endpoints,
        crons: pack.crons,
        models: pack.models,
      });
      for (const next of pack.app.dependencies) {
        if (!seen.has(next)) queue.push(next);
      }
    }

    return c.json({ ...own, modules, dependencies });
  });

  // ---------- 预览渲染器数据与预览接口（仅后台预览使用） ----------
  app.get('/__platform/preview/:appKey/:frontendKey/__bootstrap', async (c) => {
    const appRec = getAppRecord(c.req.param('appKey'));
    const frontendKey = c.req.param('frontendKey');
    const frontendRec = store
      .list('frontend')
      .find((rec) => rec.appKey === appRec.name && rec.name === frontendKey);
    if (!frontendRec) throw new PlatformError(404, `前端应用不存在: ${frontendKey}`);
    const pages = await Promise.all(
      store
        .list('page')
        .filter((rec) => rec.appKey === appRec.name && rec.frontend === frontendKey)
        .map(async (rec) => {
          const compiled = await compileClientCode(`page:${rec.id}`, rec.code, rec.updatedAt);
          return {
            id: rec.id,
            config: rec.config,
            code: compiled.code,
            ...(compiled.error ? { error: compiled.error } : {}),
          };
        }),
    );
    const modules = await Promise.all(
      store.list('module').map(async (rec) => {
        const compiled = await compileClientCode(rec.name, rec.code, rec.updatedAt);
        return { name: rec.name, code: compiled.code, ...(compiled.error ? { error: compiled.error } : {}) };
      }),
    );
    return c.json({
      app: {
        name: appRec.name,
        title: String(appRec.config?.title ?? ''),
        dependencies: Array.isArray(appRec.config?.dependencies) ? appRec.config.dependencies : [],
      },
      frontend: { key: frontendRec.name, title: String(frontendRec.config?.title ?? '') },
      pages,
      modules,
    });
  });

  // 预览接口调用：页面 fetch('http(s)://<targetApp>/...') 由客户端改写到这里；校验当前应用对目标应用的依赖
  app.all('/__platform/preview/:appKey/__fetch/:targetAppKey/*', async (c) => {
    const caller = getAppRecord(c.req.param('appKey'));
    const targetKey = c.req.param('targetAppKey');
    getAppRecord(targetKey);
    const callerDeps = Array.isArray(caller.config?.dependencies) ? (caller.config.dependencies as string[]) : [];
    if (targetKey !== caller.name && !callerDeps.includes(targetKey)) {
      return c.json({ error: `应用 ${caller.name} 未依赖 ${targetKey}，无法访问` }, 403);
    }

    const match = c.req.path.match(/^\/__platform\/preview\/[^/]+\/__fetch\/[^/]+(\/.*)?$/);
    const pathname = match && match[1] ? match[1] : '/';
    const method = c.req.method.toUpperCase();
    const url = new URL(c.req.url);

    for (const ep of store.list('endpoint')) {
      if (ep.appKey !== targetKey) continue;
      const cfg = ep.config ?? {};
      if (String(cfg.method).toUpperCase() !== method) continue;
      const params = matchPath(String(cfg.path ?? ''), pathname);
      if (!params) continue;

      const query: Record<string, string> = {};
      url.searchParams.forEach((value, key) => {
        query[key] = value;
      });
      let body: unknown;
      if (method !== 'GET' && method !== 'HEAD') body = await readBodyOptional(c);

      const ctx = {
        method,
        path: pathname,
        params,
        query,
        body,
        headers: Object.fromEntries(c.req.raw.headers.entries()),
        db: db.api(targetKey),
        log: (...args: unknown[]) => console.log(`[preview ${ep.name}]`, ...args),
      };
      try {
        const result = await modules.createSession(targetKey).invokeCode(ep.code, ctx, ep.name);
        if (result === undefined) return c.body(null, 204);
        return c.body(JSON.stringify(toJsonSafe(result)), 200, {
          'Content-Type': 'application/json; charset=utf-8',
        });
      } catch (err) {
        const status = errorStatus(err);
        if (status >= 500) console.error(err);
        return c.json({ error: errorMessage(err) }, status as 400);
      }
    }
    return c.json({ error: `接口不存在: ${method} ${pathname}` }, 404);
  });

  // ---------- 后台按需测试运行：共享模块指定函数，或接口/定时任务记录自身的代码 ----------
  app.post('/__platform/run', async (c) => {
    const payload = (await readBodyOptional(c)) as any;
    if (!payload || typeof payload !== 'object') throw new PlatformError(400, '请求体格式错误');
    const recordId = typeof payload.recordId === 'string' ? payload.recordId : '';
    const moduleFile = typeof payload.file === 'string' ? payload.file.trim() : '';
    if (!recordId && !moduleFile) throw new PlatformError(400, '请提供 file 或 recordId');
    const handler =
      typeof payload.handler === 'string' && payload.handler.trim() ? payload.handler.trim() : 'main';
    const extra = payload.ctx && typeof payload.ctx === 'object' ? payload.ctx : {};
    const appKeyInput = typeof payload.appKey === 'string' ? payload.appKey.trim() : '';
    const ctx = {
      method: typeof extra.method === 'string' ? extra.method : 'TEST',
      path: typeof extra.path === 'string' ? extra.path : '/',
      params: extra.params && typeof extra.params === 'object' ? extra.params : {},
      query: extra.query && typeof extra.query === 'object' ? extra.query : {},
      headers: extra.headers && typeof extra.headers === 'object' ? extra.headers : {},
      body: extra.body,
      db: db.api(appKeyInput || (recordId ? store.get(recordId)?.appKey ?? '' : '')),
      log: (...args: unknown[]) => console.log(`[run ${recordId || `${moduleFile}#${handler}`}]`, ...args),
    };
    const startedAt = Date.now();
    try {
      let result: unknown;
      if (recordId) {
        const rec = store.get(recordId);
        if (!rec) throw new PlatformError(404, '记录不存在');
        result = await modules.createSession(rec.appKey).invokeCode(rec.code, ctx, rec.name);
      } else {
        let sessionAppKey: string | undefined;
        if (appKeyInput) {
          if (!store.find('app', appKeyInput)) throw new PlatformError(404, `应用不存在: ${appKeyInput}`);
          sessionAppKey = appKeyInput;
        }
        result = await modules.createSession(sessionAppKey).invoke(moduleFile, handler, ctx);
      }
      return c.json({ ok: true, result: toJsonSafe(result), durationMs: Date.now() - startedAt });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err), durationMs: Date.now() - startedAt });
    }
  });

  // ---------- 定时任务：只读配置状态与后台手动运行（不自动调度） ----------
  app.get('/__platform/crons', (c) => c.json({ jobs: cronRunner.list() }));

  app.post('/__platform/crons/:id/run', async (c) => {
    const result = await cronRunner.runNow(c.req.param('id'));
    return c.json(result);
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

  // ---------- 共享数据库的数据 API（供外部运行时调用；按后端应用区分） ----------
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

  // ---------- 管理后台 ----------
  app.get('/admin', (c) => serveIndex(c, adminDist));
  app.get('/admin/*', async (c) => {
    const rel = c.req.path.slice('/admin/'.length);
    if (rel) {
      const file = await loadStatic(adminDist, rel);
      if (file) return fileResponse(c, file);
    }
    return serveIndex(c, adminDist);
  });

  // ---------- 其它：根路径重定向、预览渲染器、静态资源 ----------
  app.all('*', async (c) => {
    const method = c.req.method.toUpperCase();
    const url = new URL(c.req.url);
    const pathname = url.pathname;

    if (pathname === '/') return c.redirect('/admin', 302);

    if (pathname === '/__platform' || pathname.startsWith('/__platform/')) {
      return c.json({ error: '接口不存在' }, 404);
    }

    if (method === 'GET' || method === 'HEAD') {
      if (pathname !== '/') {
        const file = await loadStatic(clientDist, pathname.slice(1));
        if (file) return fileResponse(c, file);
      }
      // 预览渲染器（客户端构建产物）
      if (/^\/__preview\/[^/]+(?:\/.*)?$/.test(pathname)) {
        return serveIndex(c, clientDist);
      }
    }
    return c.json({ error: `未找到: ${method} ${pathname}` }, 404);
  });

  const server = serve({ fetch: app.fetch, port, hostname: host });

  return {
    port,
    host,
    server,
    app,
    store,
    db,
    modules,
    cronRunner,
    close: () => {
      server.close();
    },
  };
}
