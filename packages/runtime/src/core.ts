import type { DbClient } from './db-client.ts';

export interface CodeObject {
  name: string;
  code: string;
  error?: string;
}

export interface ManifestPage {
  id: string;
  name: string;
  route: string;
  title: string;
  entry: string;
}

export interface ManifestFrontend {
  key: string;
  title: string;
  bootstrap: string;
  pages: ManifestPage[];
}

export interface ManifestEndpoint {
  id: string;
  name: string;
  method: string;
  path: string;
  entry: string;
}

export interface ManifestCron {
  id: string;
  name: string;
  schedule: string;
  enabled: boolean;
  entry: string;
}

export interface ManifestApp {
  key: string;
  title: string;
  dependencies: string[];
  frontends: ManifestFrontend[];
  endpoints: ManifestEndpoint[];
  crons: ManifestCron[];
  models: Array<{ id: string; name: string; config: Record<string, any> }>;
  scripts: { flag: string; endpointBootstrap: string; cronBootstrap: string };
}

export interface Manifest {
  modules: Record<string, string>;
  apps: Record<string, ManifestApp>;
  graph: Record<string, Record<string, string>>;
}

export interface SnapshotBundle {
  hash: string;
  manifest: Manifest;
  objects: Record<string, CodeObject>;
}

export interface SnapshotMeta {
  id: string;
  name: string;
  message?: string;
  hash: string;
  createdAt: number;
}

export interface RuntimePackage {
  appKey: string;
  app: { key: string; title: string; dependencies: string[] };
  workingRoot: string;
  snapshots: SnapshotMeta[];
  scripts: ManifestApp['scripts'];
}

export class RuntimeError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RuntimeError';
    this.status = status;
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function errorStatus(err: unknown, fallback = 500): number {
  if (err instanceof RuntimeError) return err.status;
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 600 ? status : fallback;
}

export function toJsonSafe(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

export function matchEndpointPath(pattern: string, pathname: string): Record<string, string> | null {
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

function headerRecord(headers: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof headers.forEach === 'function' && !Array.isArray(headers)) {
    headers.forEach((value: string, key: string) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const pair of headers) out[String(pair[0])] = String(pair[1]);
    return out;
  }
  for (const [key, value] of Object.entries(headers)) out[key] = String(value);
  return out;
}

export function evalContextFromHeaders(
  headers: Record<string, string> = {},
  extra: Record<string, any> = {},
): { user: string | null; tenant: string | null; headers: Record<string, string> } {
  const lower: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) lower[key.toLowerCase()] = value;
  const user =
    typeof extra.user === 'string' && extra.user
      ? extra.user
      : lower['x-user'] ?? lower['x-platform-user'] ?? null;
  const tenant =
    typeof extra.tenant === 'string' && extra.tenant
      ? extra.tenant
      : lower['x-tenant'] ?? lower['x-platform-tenant'] ?? null;
  return { user, tenant, headers };
}

export class ModuleRegistry {
  private entries = new Map<string, { object: CodeObject; refs: number }>();

  retain(hash: string, object: CodeObject): void {
    const existing = this.entries.get(hash);
    if (existing) {
      existing.refs += 1;
      return;
    }
    this.entries.set(hash, { object, refs: 1 });
  }

  release(hash: string): void {
    const entry = this.entries.get(hash);
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs <= 0) this.entries.delete(hash);
  }

  get(hash: string): CodeObject | undefined {
    return this.entries.get(hash)?.object;
  }

  stats(): { modules: number; refs: number } {
    let refs = 0;
    for (const entry of this.entries.values()) refs += entry.refs;
    return { modules: this.entries.size, refs };
  }
}

export class InvocationHandle {
  private registry: ModuleRegistry;
  private bundle: SnapshotBundle;
  private held = new Set<string>();

  constructor(registry: ModuleRegistry, bundle: SnapshotBundle) {
    this.registry = registry;
    this.bundle = bundle;
  }

  get bundleHash(): string {
    return this.bundle.hash;
  }

  retainHash(hash: string): CodeObject {
    const object = this.bundle.objects[hash];
    if (!object) throw new RuntimeError(500, `快照 ${this.bundle.hash.slice(0, 12)} 缺少模块 ${hash.slice(0, 12)}`);
    if (!this.held.has(hash)) {
      this.registry.retain(hash, object);
      this.held.add(hash);
    }
    return object;
  }

  releaseAll(): void {
    for (const hash of this.held) this.registry.release(hash);
    this.held.clear();
  }
}

export interface SessionOptions {
  bundle: SnapshotBundle;
  handle: InvocationHandle;
  appKey: string;
  dbClient: DbClient;
  log: (...args: unknown[]) => void;
  requestApp?: (targetAppKey: string, request: Request) => Promise<Response>;
}

export class SnapshotSession {
  private opts: SessionOptions;
  private cache = new Map<string, { exports: any }>();

  constructor(opts: SessionOptions) {
    this.opts = opts;
  }

  get bundle(): SnapshotBundle {
    return this.opts.bundle;
  }

  get appKey(): string {
    return this.opts.appKey;
  }

  get dbApi(): { model: (name: string) => any; models: () => string[] } {
    const app = this.opts.bundle.manifest.apps[this.opts.appKey];
    const models = app ? app.models.map((item) => item.name) : [];
    return this.opts.dbClient.api(this.opts.appKey, models);
  }

  get db(): { model: (name: string) => any; models: () => string[] } {
    return this.dbApi;
  }

  loadHash(hash: string): any {
    const cached = this.cache.get(hash);
    if (cached) return cached.exports;
    const object = this.opts.handle.retainHash(hash);
    if (object.error) throw new RuntimeError(500, `${object.name} 编译失败: ${object.error}`);
    const mod = { exports: {} as any };
    this.cache.set(hash, mod);
    const localRequire = (spec: string): any => {
      if (spec === 'db') return this.dbApi;
      if (spec.startsWith('node:')) {
        throw new RuntimeError(500, `模块不能加载 Node 内置模块 "${spec}"`);
      }
      const target = this.opts.bundle.manifest.graph[hash]?.[spec];
      if (!target) {
        throw new RuntimeError(500, `无法解析模块依赖 "${spec}"（来自 ${object.name}）`);
      }
      return this.loadHash(target);
    };
    try {
      const fn = new Function(
        'exports',
        'require',
        'module',
        '__filename',
        'fetch',
        `${object.code}\n//# sourceURL=runtime/${object.name}`,
      );
      fn(mod.exports, localRequire, mod, object.name, this.sessionFetch);
    } catch (err) {
      this.cache.delete(hash);
      if (err instanceof RuntimeError) throw err;
      throw new RuntimeError(500, `${object.name} 执行出错: ${errorMessage(err)}`);
    }
    return mod.exports;
  }

  pickFunction(exports: any, handler = 'default'): (...args: any[]) => any {
    const name = handler || 'default';
    if (typeof exports === 'function') {
      if (name === 'default' || name === 'main') return exports;
      if (typeof exports[name] === 'function') return exports[name];
    }
    if (exports && typeof exports === 'object') {
      if (typeof exports[name] === 'function') return exports[name];
      if (typeof exports.default === 'function' && (name === 'default' || name === 'main')) {
        return exports.default;
      }
      if (typeof exports.main === 'function' && (name === 'main' || name === 'default')) {
        return exports.main;
      }
    }
    throw new RuntimeError(500, `入口脚本未导出函数 "${name}"`);
  }

  async invokeFunction(hash: string, handler: string, args: unknown[]): Promise<any> {
    const object = this.opts.handle.retainHash(hash);
    const exports = this.loadHash(hash);
    let fn: (...args: any[]) => any;
    try {
      fn = this.pickFunction(exports, handler);
    } catch (err) {
      throw new RuntimeError(500, `${object.name}: ${errorMessage(err)}`);
    }
    return await fn.apply(exports, args);
  }

  private sessionFetch = async (input: any, init?: { method?: string; headers?: any; body?: any }): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    if (typeof raw !== 'string') throw new TypeError('fetch 参数无效');
    let url: URL;
    try {
      url = new URL(raw, 'http://localhost');
    } catch {
      throw new TypeError(`fetch 地址无效: ${raw}`);
    }
    const host = url.hostname;
    const manifest = this.opts.bundle.manifest;
    const targetApp = /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(host) ? manifest.apps[host] : undefined;
    if (!targetApp) {
      if (/^https?:\/\//i.test(raw)) return globalThis.fetch(raw, init as RequestInit);
      throw new TypeError(`fetch 必须使用应用地址 http(s)://<appKey>/... 或完整外部 URL: ${raw}`);
    }
    if (host !== this.opts.appKey) {
      const deps = manifest.apps[this.opts.appKey]?.dependencies ?? [];
      if (!deps.includes(host)) {
        throw new TypeError(`应用 ${this.opts.appKey} 未依赖 ${host}，无法访问`);
      }
    }

    const method = String(init?.method || 'GET').toUpperCase();
    const headers = headerRecord(init?.headers);
    if (this.opts.requestApp) {
      const requestHeaders = new Headers();
      for (const [key, value] of Object.entries(headers)) requestHeaders.set(key, value);
      let requestBody: string | undefined;
      if (method !== 'GET' && method !== 'HEAD' && init?.body !== undefined) {
        if (typeof init.body === 'string') {
          requestBody = init.body;
        } else {
          requestBody = JSON.stringify(init.body);
          if (!requestHeaders.has('content-type')) requestHeaders.set('content-type', 'application/json');
        }
      }
      const request = new Request(`http://runtime.local${url.pathname}${url.search}`, {
        method,
        headers: requestHeaders,
        ...(requestBody !== undefined ? { body: requestBody } : {}),
      });
      return await this.opts.requestApp(host, request);
    }
    let body: unknown = init?.body;
    if (typeof body === 'string' && body.trim()) {
      try {
        body = JSON.parse(body);
      } catch {
        // keep string body
      }
    }

    let matched: ManifestEndpoint | undefined;
    let params: Record<string, string> | null = null;
    for (const ep of targetApp.endpoints) {
      if (ep.method.toUpperCase() !== method) continue;
      const candidate = matchEndpointPath(ep.path, url.pathname);
      if (candidate) {
        matched = ep;
        params = candidate;
        break;
      }
    }
    const jsonResponse = (data: unknown, status: number): Response =>
      new Response(JSON.stringify(data === undefined ? null : data), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    if (!matched || !params) {
      return jsonResponse({ error: `接口不存在: ${method} ${url.pathname}` }, 404);
    }

    const query: Record<string, string> = {};
    url.searchParams.forEach((value, key) => {
      query[key] = value;
    });
    const nested = new SnapshotSession({
      bundle: this.opts.bundle,
      handle: this.opts.handle,
      appKey: host,
      dbClient: this.opts.dbClient,
      log: this.opts.log,
    });
    const ctx = {
      method,
      path: url.pathname,
      params,
      query,
      body,
      headers,
      db: nested.dbApi,
      log: (...args: unknown[]) => this.opts.log(`[fetch ${host}${url.pathname}]`, ...args),
    };
    try {
      const result = await nested.invokeFunction(matched.entry, 'default', [ctx]);
      if (result === undefined) return new Response(null, { status: 204 });
      return jsonResponse(toJsonSafe(result), 200);
    } catch (err) {
      return jsonResponse({ error: errorMessage(err) }, errorStatus(err));
    }
  };
}
