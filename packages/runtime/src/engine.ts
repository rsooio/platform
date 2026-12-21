import { DbClient } from './db-client.ts';
import {
  InvocationHandle,
  ModuleRegistry,
  RuntimeError,
  SnapshotSession,
  errorMessage,
  evalContextFromHeaders,
  toJsonSafe,
} from './core.ts';
import type {
  ManifestApp,
  ManifestCron,
  ManifestEndpoint,
  RuntimePackage,
  SnapshotBundle,
  SnapshotMeta,
} from './core.ts';

export interface EvalContext {
  user: string | null;
  tenant: string | null;
  headers: Record<string, string>;
  trigger?: string;
  [key: string]: unknown;
}

interface SelectedSnapshot {
  bundle: SnapshotBundle;
  hash: string;
  handle: InvocationHandle;
  meta?: SnapshotMeta;
}

export interface CronEventSystem {
  schedule(expression: string, handler: () => unknown): unknown;
}

export class RuntimeEngine {
  readonly platformUrl: string;
  readonly appKey: string;
  readonly registry = new ModuleRegistry();
  readonly dbClient: DbClient;
  pkg: RuntimePackage | null = null;
  onChange: (() => void) | null = null;
  private bundles = new Map<string, SnapshotBundle>();
  private endpointFetches = new Map<string, (request: Request) => Promise<Response>>();

  constructor(platformUrl: string, appKey: string) {
    this.platformUrl = platformUrl.replace(/\/+$/, '');
    this.appKey = appKey;
    this.dbClient = new DbClient(this.platformUrl);
  }

  private log(...args: unknown[]): void {
    console.log(`[runtime ${this.appKey}]`, ...args);
  }

  private sessionOptions(
    bundle: SnapshotBundle,
    handle: InvocationHandle,
    appKey: string,
  ): {
    bundle: SnapshotBundle;
    handle: InvocationHandle;
    appKey: string;
    dbClient: DbClient;
    log: (...args: unknown[]) => void;
    requestApp: (targetAppKey: string, request: Request) => Promise<Response>;
  } {
    return {
      bundle,
      handle,
      appKey,
      dbClient: this.dbClient,
      log: (...args: unknown[]) => this.log(...args),
      requestApp: async (targetAppKey, request) => {
        await this.buildEndpointFetch(bundle, targetAppKey);
        const key = `${bundle.hash}:${targetAppKey}`;
        const fetchFn = this.endpointFetches.get(key);
        if (!fetchFn) throw new RuntimeError(500, `接口应用组装失败: ${targetAppKey}`);
        return await fetchFn(request);
      },
    };
  }

  private async fetchJson(path: string): Promise<any> {
    const res = await fetch(this.platformUrl + path, { cache: 'no-store' });
    const text = await res.text();
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      throw new RuntimeError(res.status, (data && data.error) || `平台请求失败 (${res.status})`);
    }
    return data;
  }

  async init(): Promise<void> {
    const pkg = (await this.fetchJson(
      `/__platform/runtime/package/${encodeURIComponent(this.appKey)}`,
    )) as RuntimePackage;
    await this.applyPackage(pkg);
  }

  async applyPackage(pkg: RuntimePackage): Promise<void> {
    this.pkg = pkg;
    await this.ensureBundle(pkg.workingRoot);
    this.pruneBundles();
    this.onChange?.();
  }

  private pruneBundles(): void {
    if (!this.pkg) return;
    const keep = new Set<string>([this.pkg.workingRoot, ...this.pkg.snapshots.map((item) => item.hash)]);
    for (const hash of [...this.bundles.keys()]) {
      if (!keep.has(hash)) this.bundles.delete(hash);
    }
    for (const key of [...this.endpointFetches.keys()]) {
      if (!keep.has(key.split(':')[0])) this.endpointFetches.delete(key);
    }
    for (const key of [...this.assemblyPromises.keys()]) {
      if (!keep.has(key.split(':')[0])) this.assemblyPromises.delete(key);
    }
  }

  async ensureBundle(hash: string): Promise<SnapshotBundle> {
    const cached = this.bundles.get(hash);
    if (cached) return cached;
    const bundle = (await this.fetchJson(
      `/__platform/runtime/snapshots/${encodeURIComponent(hash)}`,
    )) as SnapshotBundle;
    this.bundles.set(hash, bundle);
    return bundle;
  }

  private currentApp(bundle: SnapshotBundle): ManifestApp {
    const app = bundle.manifest.apps[this.appKey];
    if (!app) throw new RuntimeError(404, `快照中不存在应用: ${this.appKey}`);
    return app;
  }

  private async selectSnapshot(
    workingBundle: SnapshotBundle,
    handle: InvocationHandle,
    evalContext: EvalContext,
  ): Promise<{ bundle: SnapshotBundle; hash: string; meta?: SnapshotMeta }> {
    const app = this.currentApp(workingBundle);
    const session = new SnapshotSession(this.sessionOptions(workingBundle, handle, this.appKey));
    const raw = await session.invokeFunction(app.scripts.flag, 'default', [
      { ...evalContext, appKey: this.appKey },
    ]);
    if (raw === null || raw === undefined || raw === '' || raw === 'latest' || raw === 'default' || raw === 'working') {
      return { bundle: workingBundle, hash: workingBundle.hash };
    }
    if (typeof raw !== 'string') throw new RuntimeError(500, 'flag 脚本必须返回快照名称、哈希或 id');
    const meta = this.pkg!.snapshots.find((item) => item.name === raw || item.hash === raw || item.id === raw);
    if (meta) {
      const bundle = await this.ensureBundle(meta.hash);
      return { bundle, hash: meta.hash, meta };
    }
    if (/^[0-9a-f]{64}$/.test(raw)) {
      const bundle = await this.ensureBundle(raw);
      return { bundle, hash: raw };
    }
    throw new RuntimeError(500, `flag 选中的快照不存在: ${raw}`);
  }

  private async withSelection(
    evalContext: EvalContext,
    fn: (selected: SelectedSnapshot) => Promise<any>,
  ): Promise<any> {
    if (!this.pkg) throw new RuntimeError(503, '运行时配置尚未加载');
    const working = await this.ensureBundle(this.pkg.workingRoot);
    const handles: InvocationHandle[] = [];
    const flagHandle = new InvocationHandle(this.registry, working);
    handles.push(flagHandle);
    try {
      const selection = await this.selectSnapshot(working, flagHandle, evalContext);
      const handle =
        selection.hash === working.hash
          ? flagHandle
          : (() => {
              const next = new InvocationHandle(this.registry, selection.bundle);
              handles.push(next);
              return next;
            })();
      return await fn({
        bundle: selection.bundle,
        hash: selection.hash,
        handle,
        ...(selection.meta ? { meta: selection.meta } : {}),
      });
    } finally {
      for (const handle of handles) handle.releaseAll();
    }
  }

  /** 调用接口处理函数（固定快照根 hash，嵌套 require 走该快照依赖图） */
  private async invokeEndpointHandler(
    bundle: SnapshotBundle,
    targetAppKey: string,
    entryHash: string,
    ctx: Record<string, any>,
  ): Promise<any> {
    const handle = new InvocationHandle(this.registry, bundle);
    try {
      const session = new SnapshotSession(this.sessionOptions(bundle, handle, targetAppKey));
      return await session.invokeFunction(entryHash, 'default', [ctx]);
    } finally {
      handle.releaseAll();
    }
  }

  private assemblyPromises = new Map<string, Promise<void>>();

  private buildEndpointFetch(bundle: SnapshotBundle, targetAppKey: string): Promise<void> {
    const key = `${bundle.hash}:${targetAppKey}`;
    const existing = this.assemblyPromises.get(key);
    if (existing) return existing;
    const appManifest = bundle.manifest.apps[targetAppKey];
    if (!appManifest) return Promise.reject(new RuntimeError(404, `快照中不存在应用: ${targetAppKey}`));
    const models = appManifest.models.map((item) => item.name);
    const task = (async () => {
      const handle = new InvocationHandle(this.registry, bundle);
      try {
        const session = new SnapshotSession(this.sessionOptions(bundle, handle, targetAppKey));
        const config = {
          appKey: targetAppKey,
          endpoints: appManifest.endpoints.map((ep) => ({
            id: ep.id,
            name: ep.name,
            config: { method: ep.method.toUpperCase(), path: ep.path },
            metadata: ep,
            handler: async (ctx: Record<string, any>) =>
              await this.invokeEndpointHandler(bundle, targetAppKey, ep.entry, ctx),
          })),
          db: this.dbClient.api(targetAppKey, models),
          log: (...args: unknown[]) => this.log(...args),
        };
        const fetchFn = await session.invokeFunction(appManifest.scripts.endpointBootstrap, 'default', [config]);
        if (typeof fetchFn !== 'function') {
          throw new RuntimeError(500, '接口 bootstrap 必须返回 fetch 函数');
        }
        this.endpointFetches.set(key, fetchFn as (request: Request) => Promise<Response>);
      } finally {
        handle.releaseAll();
      }
    })();
    this.assemblyPromises.set(key, task);
    task.catch((err) => {
      this.assemblyPromises.delete(key);
      this.endpointFetches.delete(key);
      console.error('[runtime] 组装接口入口失败:', errorMessage(err));
    });
    return task;
  }

  async handleHttpRequest(request: Request, evalContext: EvalContext): Promise<Response> {
    return await this.withSelection(evalContext, async (selected) => {
      await this.buildEndpointFetch(selected.bundle, this.appKey);
      const fetchFn = this.endpointFetches.get(`${selected.bundle.hash}:${this.appKey}`);
      if (!fetchFn) throw new RuntimeError(500, '接口应用组装失败');
      return await fetchFn(request);
    });
  }

  async invokeCronById(recordId: string, evalContext: EvalContext): Promise<any> {
    return await this.withSelection(evalContext, async (selected) => {
      const app = this.currentApp(selected.bundle);
      const job: ManifestCron | undefined =
        app.crons.find((item) => item.id === recordId) ?? app.crons.find((item) => item.name === recordId);
      if (!job) throw new RuntimeError(404, `定时任务不存在: ${recordId}`);
      const trigger = evalContext.trigger === 'cron' ? 'cron' : 'manual';
      const log = (...args: unknown[]) => this.log(...args);
      const session = new SnapshotSession(this.sessionOptions(selected.bundle, selected.handle, this.appKey));
      const ctx = {
        trigger,
        job: { id: job.id, name: job.name, schedule: job.schedule },
        method: 'CRON',
        path: '',
        params: {},
        query: {},
        headers: evalContext.headers ?? {},
        db: session.dbApi,
        log,
      };
      return await session.invokeFunction(job.entry, 'default', [ctx]);
    });
  }

  /** 按工作快照的定时任务 bootstrap 把它们注册到事件系统 */
  async syncCrons(events: CronEventSystem): Promise<void> {
    if (!this.pkg) return;
    const working = await this.ensureBundle(this.pkg.workingRoot);
    const app = this.currentApp(working);
    const log = (...args: unknown[]) => this.log(...args);
    const handle = new InvocationHandle(this.registry, working);
    try {
      const session = new SnapshotSession(this.sessionOptions(working, handle, this.appKey));
      const models = app.models.map((item) => item.name);
      const crons = app.crons.map((job) => ({
        id: job.id,
        name: job.name,
        config: { schedule: job.schedule, enabled: job.enabled },
        metadata: job,
        handler: async (ctx?: Record<string, any>) => {
          const headers = ctx && typeof ctx.headers === 'object' ? (ctx.headers as Record<string, string>) : {};
          const evalContext: EvalContext = {
            ...evalContextFromHeaders(headers, { user: ctx?.user, tenant: ctx?.tenant }),
            trigger: 'cron',
          };
          return await this.invokeCronById(job.id, evalContext);
        },
      }));
      await session.invokeFunction(app.scripts.cronBootstrap, 'default', [
        {
          appKey: this.appKey,
          crons,
          events,
          db: this.dbClient.api(this.appKey, models),
          log,
        },
      ]);
    } finally {
      handle.releaseAll();
    }
  }

  private debugRequest(
    endpoint: ManifestEndpoint,
    ctxIn: Record<string, any>,
    evalContext: EvalContext,
  ): Request {
    const params = ctxIn.params && typeof ctxIn.params === 'object' ? ctxIn.params : {};
    const pathname = endpoint.path.replace(/:([A-Za-z0-9_]+)/g, (_match, key: string) =>
      encodeURIComponent(String(params[key] ?? 'debug')),
    );
    const search = new URLSearchParams();
    if (ctxIn.query && typeof ctxIn.query === 'object') {
      for (const [key, value] of Object.entries(ctxIn.query)) {
        if (value !== undefined && value !== null) search.set(key, String(value));
      }
    }
    const headers = new Headers();
    if (ctxIn.headers && typeof ctxIn.headers === 'object') {
      for (const [key, value] of Object.entries(ctxIn.headers)) {
        if (value !== undefined && value !== null) headers.set(key, String(value));
      }
    }
    if (evalContext.user) headers.set('x-user', evalContext.user);
    if (evalContext.tenant) headers.set('x-tenant', evalContext.tenant);
    const method = endpoint.method.toUpperCase();
    let body: string | undefined;
    if (method !== 'GET' && method !== 'HEAD' && ctxIn.body !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(ctxIn.body);
    }
    return new Request(`http://runtime.local${pathname}${search.toString() ? `?${search}` : ''}`, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
    });
  }

  async invokeEndpointById(recordId: string, ctxIn: Record<string, any>, evalContext: EvalContext): Promise<any> {
    return await this.withSelection(evalContext, async (selected) => {
      const appManifest = this.currentApp(selected.bundle);
      const endpoint = appManifest.endpoints.find((item) => item.id === recordId);
      if (!endpoint) throw new RuntimeError(404, `接口不存在: ${recordId}`);
      const request = this.debugRequest(endpoint, ctxIn, evalContext);
      await this.buildEndpointFetch(selected.bundle, this.appKey);
      const fetchFn = this.endpointFetches.get(`${selected.bundle.hash}:${this.appKey}`);
      if (!fetchFn) throw new RuntimeError(500, '接口应用组装失败');
      const response = await fetchFn(request);
      const text = await response.text();
      if (response.status === 204) return undefined;
      let data: any = text;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        // keep text
      }
      if (!response.ok) {
        const message =
          data && typeof data === 'object' && typeof data.error === 'string'
            ? data.error
            : text || `HTTP ${response.status}`;
        throw new RuntimeError(response.status, message);
      }
      return data;
    });
  }

  async invokeModule(
    fileInput: string,
    handler: string,
    appKeyInput: string,
    ctxIn: Record<string, any>,
  ): Promise<any> {
    const file = fileInput.trim().replace(/^\/+/, '');
    if (!file) throw new RuntimeError(400, '缺少模块文件');
    const evalContext = evalContextFromHeaders(
      ctxIn.headers && typeof ctxIn.headers === 'object' ? ctxIn.headers : {},
      { user: ctxIn.user, tenant: ctxIn.tenant },
    );
    return await this.withSelection(evalContext, async (selected) => {
      const hash = selected.bundle.manifest.modules[file];
      if (!hash) throw new RuntimeError(404, `共享模块不存在: ${file}`);
      const sessionAppKey =
        appKeyInput && selected.bundle.manifest.apps[appKeyInput] ? appKeyInput : this.appKey;
      const log = (...args: unknown[]) => this.log(...args);
      const session = new SnapshotSession(this.sessionOptions(selected.bundle, selected.handle, sessionAppKey));
      const ctx = {
        method: 'TEST',
        path: '/',
        params: ctxIn.params && typeof ctxIn.params === 'object' ? ctxIn.params : {},
        query: ctxIn.query && typeof ctxIn.query === 'object' ? ctxIn.query : {},
        headers: ctxIn.headers && typeof ctxIn.headers === 'object' ? ctxIn.headers : {},
        body: ctxIn.body,
        db: session.dbApi,
        log,
      };
      return await session.invokeFunction(hash, handler || 'main', [ctx]);
    });
  }

  async invokeExec(payload: any): Promise<{ ok: boolean; result?: unknown; error?: string; durationMs: number }> {
    const startedAt = Date.now();
    const ctxIn = payload?.ctx && typeof payload.ctx === 'object' && !Array.isArray(payload.ctx) ? payload.ctx : {};
    const evalContext = evalContextFromHeaders(
      ctxIn.headers && typeof ctxIn.headers === 'object' ? ctxIn.headers : {},
      { user: ctxIn.user, tenant: ctxIn.tenant },
    );
    const kind = String(payload?.kind ?? '');
    try {
      let result: unknown;
      if (kind === 'endpoint') {
        result = await this.invokeEndpointById(String(payload?.recordId ?? ''), ctxIn, evalContext);
      } else if (kind === 'cron') {
        result = await this.invokeCronById(String(payload?.recordId ?? ''), { ...evalContext, trigger: 'manual' });
      } else if (kind === 'module') {
        result = await this.invokeModule(
          String(payload?.file ?? ''),
          String(payload?.handler || 'main'),
          String(payload?.appKey || this.appKey),
          ctxIn,
        );
      } else {
        throw new RuntimeError(400, `未知调试类型: ${kind}`);
      }
      return { ok: true, result: toJsonSafe(result), durationMs: Date.now() - startedAt };
    } catch (err) {
      return { ok: false, error: errorMessage(err), durationMs: Date.now() - startedAt };
    }
  }

  status(): Record<string, unknown> {
    return {
      appKey: this.appKey,
      workingRoot: this.pkg?.workingRoot ?? null,
      snapshots: this.pkg?.snapshots.length ?? 0,
      bundles: this.bundles.size,
      registry: this.registry.stats(),
    };
  }

  close(): void {
    this.dbClient.close();
  }
}
