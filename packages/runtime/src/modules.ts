import { transformSync } from 'esbuild';
import { PlatformError, errorMessage, errorStatus, toJsonSafe } from './types.ts';
import type { Store } from './store.ts';
import type { Db } from './db.ts';
import type { PlatformRecord } from './types.ts';

const NODE_BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'console', 'crypto', 'dgram', 'dns', 'events',
  'fs', 'http', 'http2', 'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'querystring',
  'readline', 'stream', 'timers', 'tls', 'tty', 'url', 'util', 'v8', 'vm', 'worker_threads', 'zlib',
]);

export interface ModuleSession {
  /** 运行共享模块文件中的指定导出函数 */
  invoke(file: string, handler: string, ctx: Record<string, any>): Promise<any>;
  /** 运行一段内联代码（接口/定时任务记录的代码），可 require 共享模块与 'db'、使用 fetch 访问依赖应用接口 */
  invokeCode(code: string, ctx: Record<string, any>, label?: string): Promise<any>;
}

interface SessionFetchInit {
  method?: string;
  headers?: any;
  body?: any;
}

function fileLoader(file: string): 'js' | 'jsx' | 'ts' | 'tsx' {
  if (file.endsWith('.tsx')) return 'tsx';
  if (file.endsWith('.ts')) return 'ts';
  if (file.endsWith('.jsx')) return 'jsx';
  return 'js';
}

function compileErrorText(err: any): string {
  if (Array.isArray(err?.errors) && err.errors.length) {
    return err.errors
      .map((e: any) => {
        const loc = e?.location ? `（第 ${e.location.line} 行，第 ${e.location.column + 1} 列）` : '';
        return `${e?.text ?? '编译错误'}${loc}`;
      })
      .join('；');
  }
  return err?.message || String(err);
}

function matchEndpointPath(pattern: string, pathname: string): Record<string, string> | null {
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

export class ModuleSystem {
  private store: Store;
  private db: Db;
  private compileCache = new Map<string, string>();

  constructor(store: Store, db: Db) {
    this.store = store;
    this.db = db;
  }

  /** 所有代码都先经 esbuild 转为 CJS（支持 ESM import/export；.ts/.tsx 额外剥离类型） */
  private compile(code: string, loader: 'js' | 'jsx' | 'ts' | 'tsx', sourceName: string, label: string): string {
    const cacheKey = `${loader}\u0000${code}`;
    const cached = this.compileCache.get(cacheKey);
    if (cached !== undefined) return cached;
    try {
      const out = transformSync(code, {
        loader,
        format: 'cjs',
        target: 'es2020',
        sourcefile: sourceName,
        logLevel: 'silent',
        ...(loader === 'ts' ? {} : { jsx: 'automatic' as const }),
      });
      if (this.compileCache.size > 500) this.compileCache.clear();
      this.compileCache.set(cacheKey, out.code);
      return out.code;
    } catch (err) {
      throw new PlatformError(500, `${label} 编译失败: ${compileErrorText(err)}`);
    }
  }

  /**
   * 创建一次执行的模块会话。
   * appKey 为执行上下文所属应用（后端应用）：db 读取该应用的数据模型；
   * fetch 支持 `http(s)://<appKey>/...` 形式的跨应用接口调用（只能访问自身或依赖的后端应用）。
   */
  createSession(appKey?: string): ModuleSession {
    // 共享代码文件池：module 记录（name 为文件路径，平台级共享）
    const files = new Map<string, string>();
    for (const rec of this.store.list('module')) files.set(rec.name, rec.code);
    const cache = new Map<string, { exports: any }>();

    const requireDb = () => {
      if (!appKey) {
        throw new PlatformError(500, '缺少应用上下文：无法使用 db（请在后台测试共享代码时选择后端应用）');
      }
      return this.db.api(appKey);
    };

    const jsonResponse = (data: unknown, status: number): Response =>
      new Response(JSON.stringify(data === undefined ? null : data), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });

    const sessionFetch = async (input: any, init?: SessionFetchInit): Promise<Response> => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
      if (typeof raw !== 'string') throw new TypeError('fetch 参数无效');
      let url: URL;
      try {
        url = new URL(raw, 'http://localhost');
      } catch {
        throw new TypeError(`fetch 地址无效: ${raw}`);
      }
      const host = url.hostname;
      const target = /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(host) ? this.store.find('app', host) : undefined;
      if (!target) {
        if (/^https?:\/\//i.test(raw)) return globalThis.fetch(raw, init as RequestInit);
        throw new TypeError(`fetch 必须使用应用地址 http(s)://<appKey>/... 或完整外部 URL: ${raw}`);
      }
      if (!appKey) {
        throw new TypeError(`缺少应用上下文：无法访问应用 ${host}`);
      }
      if (host !== appKey) {
        const caller = this.store.find('app', appKey);
        const deps = Array.isArray(caller?.config?.dependencies) ? (caller!.config.dependencies as string[]) : [];
        if (!deps.includes(host)) {
          throw new TypeError(`应用 ${appKey} 未依赖 ${host}，无法访问`);
        }
      }

      const method = String(init?.method || 'GET').toUpperCase();
      const headers = headerRecord(init?.headers);
      let body: unknown = init?.body;
      if (typeof body === 'string' && body.trim()) {
        try {
          body = JSON.parse(body);
        } catch {
          // keep string body
        }
      }

      let matched: PlatformRecord | undefined;
      let params: Record<string, string> | null = null;
      for (const ep of this.store.list('endpoint')) {
        if (ep.appKey !== host) continue;
        if (String(ep.config?.method).toUpperCase() !== method) continue;
        const candidate = matchEndpointPath(String(ep.config?.path ?? ''), url.pathname);
        if (candidate) {
          matched = ep;
          params = candidate;
          break;
        }
      }
      if (!matched || !params) {
        return jsonResponse({ error: `接口不存在: ${method} ${url.pathname}` }, 404);
      }

      const query: Record<string, string> = {};
      url.searchParams.forEach((value, key) => {
        query[key] = value;
      });
      const ctx = {
        method,
        path: url.pathname,
        params,
        query,
        body,
        headers,
        db: this.db.api(host),
        log: (...args: unknown[]) => console.log(`[fetch ${host}${url.pathname}]`, ...args),
      };
      try {
        const result = await this.createSession(host).invokeCode(matched.code, ctx, matched.name);
        if (result === undefined) return new Response(null, { status: 204 });
        return jsonResponse(toJsonSafe(result), 200);
      } catch (err) {
        const status = errorStatus(err);
        return jsonResponse({ error: errorMessage(err) }, status);
      }
    };

    const resolveFile = (from: string, spec: string): string => {
      if (typeof spec !== 'string' || !spec) {
        throw new PlatformError(500, 'require 参数必须是模块路径');
      }
      if (spec.startsWith('node:')) {
        throw new PlatformError(500, `模块不能加载 Node 内置模块 "${spec}"，只能 require 平台模块`);
      }
      const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
      const parts: string[] = [];
      if (spec.startsWith('./') || spec.startsWith('../')) {
        if (dir) parts.push(...dir.split('/'));
        for (const seg of spec.split('/')) {
          if (seg === '' || seg === '.') continue;
          if (seg === '..') {
            if (parts.length === 0) {
              throw new PlatformError(500, `require 路径越界: "${spec}"${from ? `（来自 ${from}）` : ''}`);
            }
            parts.pop();
          } else {
            parts.push(seg);
          }
        }
      } else {
        parts.push(...spec.replace(/^\/+/, '').split('/').filter((seg) => seg !== '' && seg !== '.'));
      }
      const base = parts.join('/');
      const hasExt = /\.(jsx?|tsx?)$/.test(base);
      const candidates = hasExt
        ? [base]
        : [
            `${base}.ts`,
            `${base}.tsx`,
            `${base}.js`,
            `${base}.jsx`,
            base,
            `${base}/index.ts`,
            `${base}/index.tsx`,
            `${base}/index.js`,
            `${base}/index.jsx`,
          ];
      for (const candidate of candidates) {
        if (files.has(candidate)) return candidate;
      }
      if (NODE_BUILTINS.has(spec)) {
        throw new PlatformError(500, `模块不能加载 Node 内置模块 "${spec}"，只能 require 平台模块`);
      }
      throw new PlatformError(500, `无法解析模块 "${spec}"${from ? `（来自 ${from}）` : ''}`);
    };

    const execute = (
      mod: { exports: any },
      code: string,
      from: string,
      sourceLabel: string,
      localRequire: (spec: string) => any,
    ): void => {
      try {
        const fn = new Function(
          'exports',
          'require',
          'module',
          '__filename',
          'fetch',
          `${code}\n//# sourceURL=${sourceLabel}`,
        );
        fn(mod.exports, localRequire, mod, from, sessionFetch);
      } catch (err) {
        if (err instanceof PlatformError) throw err;
        throw new PlatformError(500, `${sourceLabel} 执行出错: ${errorMessage(err)}`);
      }
    };

    const load = (file: string): any => {
      const cached = cache.get(file);
      if (cached) return cached.exports;
      const code = files.get(file);
      if (code === undefined) throw new PlatformError(500, `共享模块不存在: ${file}`);
      const mod = { exports: {} as any };
      cache.set(file, mod);
      const localRequire = (spec: string) => {
        if (spec === 'db') return requireDb();
        return load(resolveFile(file, spec));
      };
      try {
        const compiled = this.compile(code, fileLoader(file), file, `模块 ${file}`);
        execute(mod, compiled, file, `platform/${file}`, localRequire);
      } catch (err) {
        cache.delete(file);
        if (err instanceof PlatformError) {
          if (err.message.startsWith(`模块 ${file} 编译失败`)) throw err;
          throw new PlatformError(err.status, `模块 ${file}: ${err.message}`);
        }
        throw err;
      }
      return mod.exports;
    };

    const invoke = async (file: string, handler: string, ctx: Record<string, any>): Promise<any> => {
      const normalized = file.startsWith('/') ? file.slice(1) : file;
      const exports = load(normalized);
      const name = handler || 'main';
      let fn: unknown;
      if (exports && (typeof exports === 'object' || typeof exports === 'function') && typeof exports[name] === 'function') {
        fn = exports[name];
      } else if (typeof exports === 'function' && (name === 'main' || name === 'default')) {
        fn = exports;
      } else if (exports && typeof exports.default === 'function' && (name === 'default' || name === 'main')) {
        fn = exports.default;
      }
      if (typeof fn !== 'function') {
        throw new PlatformError(500, `共享模块 ${normalized} 未导出函数 "${name}"`);
      }
      return await (fn as (this: unknown, ctx: Record<string, any>) => unknown).call(exports, ctx);
    };

    const invokeCode = async (code: string, ctx: Record<string, any>, label = '代码'): Promise<any> => {
      const localRequire = (spec: string) => {
        if (spec === 'db') return requireDb();
        return load(resolveFile('', spec));
      };
      const mod = { exports: {} as any };
      const compiled = this.compile(code, 'ts', 'inline.ts', label);
      execute(mod, compiled, '', label, localRequire);
      const exports = mod.exports;
      let fn: unknown;
      if (typeof exports === 'function') fn = exports;
      else if (exports && typeof exports.main === 'function') fn = exports.main;
      else if (exports && typeof exports.default === 'function') fn = exports.default;
      if (typeof fn !== 'function') {
        throw new PlatformError(500, '未导出处理函数（使用 module.exports = 函数 或 exports.main = 函数）');
      }
      return await (fn as (this: unknown, ctx: Record<string, any>) => unknown).call(exports, ctx);
    };

    return { invoke, invokeCode };
  }
}
