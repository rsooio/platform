import { transformSync } from 'esbuild';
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

export class ModuleSystem {
  private store: Store;
  private db: Db;
  private compileCache = new Map<string, string>();

  constructor(store: Store, db: Db) {
    this.store = store;
    this.db = db;
  }

  /** 所有共享代码/记录代码都先经 esbuild 转为 CJS（支持 ESM import/export 写法；.ts/.tsx 额外剥离类型） */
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
        if (spec === 'db') return dbApi;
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
