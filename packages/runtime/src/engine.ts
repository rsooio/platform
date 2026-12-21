import { DbClient } from './db-client.ts';
import {
  InvocationHandle,
  ModuleRegistry,
  RuntimeError,
  SnapshotSession,
  errorMessage,
  evalContextFromHeaders,
  matchEndpointPath,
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

interface BootstrapRequest {
  kind: 'endpoint' | 'cron' | 'module';
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
  evalContext: EvalContext;
  trigger?: string;
  job?: { id: string; name: string; schedule: string };
  execute: (session: SnapshotSession, extra: Record<string, any>) => Promise<any>;
}

export interface HttpRequestInput {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
  evalContext: EvalContext;
}

export class RuntimeEngine {
  readonly platformUrl: string;
  readonly appKey: string;
  readonly registry = new ModuleRegistry();
  readonly dbClient: DbClient;
  pkg: RuntimePackage | null = null;
  onChange: (() => void) | null = null;
  private bundles = new Map<string, SnapshotBundle>();

  constructor(platformUrl: string, appKey: string) {
    this.platformUrl = platformUrl.replace(/\/+$/, '');
    this.appKey = appKey;
    this.dbClient = new DbClient(this.platformUrl);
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
    const pkg = (await this.fetchJson(`/__platform/runtime/package/${encodeURIComponent(this.appKey)}`)) as RuntimePackage;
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
  }

  async ensureBundle(hash: string): Promise<SnapshotBundle> {
    const cached = this.bundles.get(hash);
    if (cached) return cached;
    const bundle = (await this.fetchJson(`/__platform/runtime/snapshots/${encodeURIComponent(hash)}`)) as SnapshotBundle;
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
    const session = new SnapshotSession({
      bundle: workingBundle,
      handle,
      appKey: this.appKey,
      dbClient: this.dbClient,
      log: (...args: unknown[]) => console.log(`[runtime ${this.appKey}]`, ...args),
    });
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

  private async runWithBootstrap(selected: SelectedSnapshot, request: BootstrapRequest): Promise<any> {
    const app = this.currentApp(selected.bundle);
    const log = (...args: unknown[]) => console.log(`[runtime ${this.appKey}]`, ...args);
    const session = new SnapshotSession({
      bundle: selected.bundle,
      handle: selected.handle,
      appKey: this.appKey,
      dbClient: this.dbClient,
      log,
    });
    const baseCtx: Record<string, any> = {
      appKey: this.appKey,
      entry: request.kind,
      method: request.method,
      path: request.path,
      params: request.params,
      query: request.query,
      body: request.body,
      headers: request.headers,
      user: request.evalContext.user,
      tenant: request.evalContext.tenant,
      evalContext: request.evalContext,
      snapshot: selected.hash,
      db: session.dbApi,
      log,
    };
    if (request.kind === 'cron') {
      baseCtx.trigger = request.trigger;
      baseCtx.job = request.job;
    }
    const next = async (overrides?: unknown): Promise<any> => {
      const extra = overrides && typeof overrides === 'object' ? (overrides as Record<string, any>) : {};
      return await request.execute(session, extra);
    };
    return await session.invokeFunction(app.scripts.serverBootstrap, 'default', [baseCtx, next]);
  }

  async invokeHttp(input: HttpRequestInput): Promise<any> {
    return await this.withSelection(input.evalContext, async (selected) => {
      const app = this.currentApp(selected.bundle);
      let matched: ManifestEndpoint | undefined;
      let params: Record<string, string> | null = null;
      for (const ep of app.endpoints) {
        if (ep.method.toUpperCase() !== input.method) continue;
        const candidate = matchEndpointPath(ep.path, input.path);
        if (candidate) {
          matched = ep;
          params = candidate;
          break;
        }
      }
      if (!matched || !params) {
        throw new RuntimeError(404, `接口不存在: ${input.method} ${input.path}`);
      }
      const endpoint = matched;
      const endpointParams = params;
      const log = (...args: unknown[]) => console.log(`[runtime ${this.appKey}]`, ...args);
      return await this.runWithBootstrap(selected, {
        kind: 'endpoint',
        method: input.method,
        path: input.path,
        params: endpointParams,
        query: input.query,
        headers: input.headers,
        body: input.body,
        evalContext: input.evalContext,
        execute: async (session, extra) => {
          const ctx = {
            method: input.method,
            path: input.path,
            params: endpointParams,
            query: input.query,
            headers: input.headers,
            body: input.body,
            db: session.dbApi,
            log,
            ...extra,
          };
          return await session.invokeFunction(endpoint.entry, 'default', [ctx]);
        },
      });
    });
  }

  async invokeCronById(recordId: string, evalContext: EvalContext): Promise<any> {
    return await this.withSelection(evalContext, async (selected) => {
      const app = this.currentApp(selected.bundle);
      const job: ManifestCron | undefined =
        app.crons.find((item) => item.id === recordId) ?? app.crons.find((item) => item.name === recordId);
      if (!job) throw new RuntimeError(404, `定时任务不存在: ${recordId}`);
      const trigger = evalContext.trigger === 'cron' ? 'cron' : 'manual';
      const log = (...args: unknown[]) => console.log(`[runtime ${this.appKey}]`, ...args);
      const headers = evalContext.headers ?? {};
      return await this.runWithBootstrap(selected, {
        kind: 'cron',
        method: 'CRON',
        path: '',
        params: {},
        query: {},
        headers,
        body: undefined,
        evalContext,
        trigger,
        job: { id: job.id, name: job.name, schedule: job.schedule },
        execute: async (session, extra) => {
          const ctx = {
            trigger,
            job: { id: job.id, name: job.name, schedule: job.schedule },
            method: 'CRON',
            path: '',
            params: {},
            query: {},
            headers,
            db: session.dbApi,
            log,
            ...extra,
          };
          return await session.invokeFunction(job.entry, 'default', [ctx]);
        },
      });
    });
  }

  async invokeEndpointById(recordId: string, ctxIn: Record<string, any>, evalContext: EvalContext): Promise<any> {
    return await this.withSelection(evalContext, async (selected) => {
      const app = this.currentApp(selected.bundle);
      const endpoint = app.endpoints.find((item) => item.id === recordId);
      if (!endpoint) throw new RuntimeError(404, `接口不存在: ${recordId}`);
      const params = ctxIn.params && typeof ctxIn.params === 'object' ? ctxIn.params : {};
      const query = ctxIn.query && typeof ctxIn.query === 'object' ? ctxIn.query : {};
      const headers = ctxIn.headers && typeof ctxIn.headers === 'object' ? ctxIn.headers : {};
      const log = (...args: unknown[]) => console.log(`[runtime ${this.appKey}]`, ...args);
      return await this.runWithBootstrap(selected, {
        kind: 'endpoint',
        method: endpoint.method,
        path: endpoint.path,
        params,
        query,
        headers,
        body: ctxIn.body,
        evalContext,
        execute: async (session, extra) => {
          const ctx = {
            method: endpoint.method,
            path: endpoint.path,
            params,
            query,
            headers,
            body: ctxIn.body,
            db: session.dbApi,
            log,
            ...extra,
          };
          return await session.invokeFunction(endpoint.entry, 'default', [ctx]);
        },
      });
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
      const sessionAppKey = appKeyInput && selected.bundle.manifest.apps[appKeyInput] ? appKeyInput : this.appKey;
      const log = (...args: unknown[]) => console.log(`[runtime ${this.appKey}]`, ...args);
      return await this.runWithBootstrap(selected, {
        kind: 'module',
        method: 'TEST',
        path: '/',
        params: ctxIn.params && typeof ctxIn.params === 'object' ? ctxIn.params : {},
        query: ctxIn.query && typeof ctxIn.query === 'object' ? ctxIn.query : {},
        headers: ctxIn.headers && typeof ctxIn.headers === 'object' ? ctxIn.headers : {},
        body: ctxIn.body,
        evalContext,
        execute: async (_session, extra) => {
          const session = new SnapshotSession({
            bundle: selected.bundle,
            handle: selected.handle,
            appKey: sessionAppKey,
            dbClient: this.dbClient,
            log,
          });
          const ctx = {
            method: 'TEST',
            path: '/',
            params: ctxIn.params && typeof ctxIn.params === 'object' ? ctxIn.params : {},
            query: ctxIn.query && typeof ctxIn.query === 'object' ? ctxIn.query : {},
            headers: ctxIn.headers && typeof ctxIn.headers === 'object' ? ctxIn.headers : {},
            body: ctxIn.body,
            db: session.dbApi,
            log,
            ...extra,
          };
          return await session.invokeFunction(hash, handler || 'main', [ctx]);
        },
      });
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

  workingCrons(): ManifestCron[] {
    if (!this.pkg) return [];
    const bundle = this.bundles.get(this.pkg.workingRoot);
    const app = bundle?.manifest.apps[this.appKey];
    return app ? app.crons : [];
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
