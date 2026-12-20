import { PlatformError, errorMessage } from './types.ts';
import type { Store } from './store.ts';
import type { Db } from './db.ts';

const NODE_BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'console', 'crypto', 'dgram', 'dns', 'events',
  'fs', 'http', 'http2', 'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'querystring',
  'readline', 'stream', 'timers', 'tls', 'tty', 'url', 'util', 'v8', 'vm', 'worker_threads', 'zlib',
]);

export interface ModuleSession {
  /** 运行共享模块文件中的指定导出函数 */
  invoke(file: string, handler: string, ctx: Record<string, any>): Promise<any>;
  /** 运行一段内联代码（接口/定时任务记录的代码），可 require 共享模块与 'db' */
  invokeCode(code: string, ctx: Record<string, any>, label?: string): Promise<any>;
}

export class ModuleSystem {
  private store: Store;
  private db: Db;

  constructor(store: Store, db: Db) {
    this.store = store;
    this.db = db;
  }

  createSession(): ModuleSession {
    // 共享代码文件池：module 记录（name 为文件路径）
    const files = new Map<string, string>();
    for (const rec of this.store.list('module')) files.set(rec.name, rec.code);
    const cache = new Map<string, { exports: any }>();
    const dbApi = this.db.api();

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
      const candidates = base.endsWith('.js')
        ? [base]
        : [`${base}.js`, base, `${base}/index.js`];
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
        const fn = new Function('exports', 'require', 'module', '__filename', `${code}\n//# sourceURL=${sourceLabel}`);
        fn(mod.exports, localRequire, mod, from);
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
        if (spec === 'db') return dbApi;
        return load(resolveFile(file, spec));
      };
      try {
        execute(mod, code, file, `platform/${file}`, localRequire);
      } catch (err) {
        cache.delete(file);
        if (err instanceof PlatformError) throw new PlatformError(err.status, `模块 ${file}: ${err.message}`);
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
        if (spec === 'db') return dbApi;
        return load(resolveFile('', spec));
      };
      const mod = { exports: {} as any };
      execute(mod, code, '', label, localRequire);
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
