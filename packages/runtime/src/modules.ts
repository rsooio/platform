import { PlatformError, errorMessage } from './types.ts';
import type { Store } from './store.ts';
import type { Db } from './db.ts';

const NODE_BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'console', 'crypto', 'dgram', 'dns', 'events',
  'fs', 'http', 'http2', 'https', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'querystring',
  'readline', 'stream', 'timers', 'tls', 'tty', 'url', 'util', 'v8', 'vm', 'worker_threads', 'zlib',
]);

export interface ModuleSession {
  invoke(moduleFile: string, handler: string, ctx: Record<string, any>): Promise<any>;
}

export class ModuleSystem {
  private store: Store;
  private db: Db;

  constructor(store: Store, db: Db) {
    this.store = store;
    this.db = db;
  }

  listFiles(): string[] {
    return this.store
      .list('module')
      .map((rec) => rec.name)
      .sort();
  }

  createSession(): ModuleSession {
    // 后端文件池：共享模块 + 接口文件 + 定时任务文件
    const files = new Map<string, string>();
    for (const rec of this.store.list()) {
      if (rec.type === 'module' || rec.type === 'endpoint' || rec.type === 'cron') {
        files.set(rec.name, rec.code);
      }
    }
    const cache = new Map<string, { exports: any }>();
    const dbApi = this.db.api();

    const resolveFile = (from: string, spec: string): string => {
      if (typeof spec !== 'string' || !spec) {
        throw new PlatformError(500, `require 参数必须是模块路径（来自 ${from}）`);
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
              throw new PlatformError(500, `require 路径越界: "${spec}"（来自 ${from}）`);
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
      throw new PlatformError(500, `无法解析模块 "${spec}"（来自 ${from}）`);
    };

    const load = (file: string): any => {
      const cached = cache.get(file);
      if (cached) return cached.exports;
      const code = files.get(file);
      if (code === undefined) {
        throw new PlatformError(500, `模块文件不存在: ${file}`);
      }
      const mod = { exports: {} as any };
      cache.set(file, mod);
      const localRequire = (spec: string) => {
        if (spec === 'db') return dbApi;
        return load(resolveFile(file, spec));
      };
      try {
        const fn = new Function(
          'exports',
          'require',
          'module',
          '__filename',
          `${code}\n//# sourceURL=platform/${file}`,
        );
        fn(mod.exports, localRequire, mod, file);
      } catch (err) {
        cache.delete(file);
        if (err instanceof PlatformError) throw err;
        throw new PlatformError(500, `模块 ${file} 执行出错: ${errorMessage(err)}`);
      }
      return mod.exports;
    };

    const invoke = async (moduleFile: string, handler: string, ctx: Record<string, any>): Promise<any> => {
      const file = moduleFile.startsWith('/') ? moduleFile.slice(1) : moduleFile;
      const exports = load(file);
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
        throw new PlatformError(500, `模块 ${file} 未导出函数 "${name}"`);
      }
      return await (fn as (this: unknown, ctx: Record<string, any>) => unknown).call(exports, ctx);
    };

    return { invoke };
  }
}
