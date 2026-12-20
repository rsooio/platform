import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as RouterDOM from 'react-router-dom';
import * as jsxRuntime from 'react/jsx-runtime';
import * as runtime from './runtime.ts';
import type { BootstrapData } from './types.ts';

export type RuntimeExports = typeof runtime & {
  h: typeof React.createElement;
  React: typeof React;
};

export const runtimeExports: RuntimeExports = {
  ...runtime,
  h: React.createElement,
  React,
};

type AnyComponent = React.ComponentType<any>;

export interface ModuleLoader {
  getPage(id: string): AnyComponent;
}

interface Entry {
  label: string;
  code: string;
  error?: string;
  /** require 相对路径的基准：共享模块为自己的路径，页面为根（空字符串） */
  from: string;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 浏览器端 CJS 模块系统。
 * 共享代码（module 记录，name 为文件路径）组成共享文件池；页面（page 记录）没有路径，
 * 以 page:<id> 作为入口，require 只能解析共享文件池中的模块（从根路径开始）。
 */
export function createLoader(
  data: Pick<BootstrapData, 'pages' | 'modules'>,
  runtimeModule: RuntimeExports = runtimeExports,
): ModuleLoader {
  const shared = new Map<string, Entry>();
  for (const mod of data.modules) {
    shared.set(mod.name, {
      label: `文件「${mod.name}」`,
      code: mod.code,
      error: mod.error,
      from: mod.name,
    });
  }
  const pages = new Map<string, Entry>();
  for (const page of data.pages) {
    pages.set(page.id, {
      label: `页面「${page.config.route || page.id}」`,
      code: page.code,
      error: page.error,
      from: '',
    });
  }

  const moduleCache = new Map<string, { exports: any }>();
  const pageCache = new Map<string, AnyComponent>();

  function resolveShared(from: string, spec: string): string {
    const parts: string[] = [];
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
      if (dir) parts.push(...dir.split('/'));
      for (const seg of spec.split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') {
          if (parts.length === 0) {
            throw new Error(`require 路径越界: "${spec}"${from ? `（来自 ${from}）` : ''}`);
          }
          parts.pop();
        } else {
          parts.push(seg);
        }
      }
    } else {
      for (const seg of spec.replace(/^\/+/, '').split('/')) {
        if (seg === '' || seg === '.') continue;
        parts.push(seg);
      }
    }
    const base = parts.join('/');
    const hasExt = /\.(jsx?|tsx?)$/.test(base);
    const candidates = hasExt
      ? [base]
      : [
          `${base}.tsx`,
          `${base}.ts`,
          `${base}.jsx`,
          `${base}.js`,
          base,
          `${base}/index.tsx`,
          `${base}/index.ts`,
          `${base}/index.jsx`,
          `${base}/index.js`,
        ];
    for (const candidate of candidates) {
      if (shared.has(candidate)) return candidate;
    }
    throw new Error(`无法解析模块 "${spec}"${from ? `（来自 ${from}）` : ''}`);
  }

  function loadModule(key: string): any {
    const cached = moduleCache.get(key);
    if (cached) return cached.exports;
    const isPage = key.startsWith('page:');
    const entry = isPage ? pages.get(key.slice(5)) : shared.get(key);
    if (!entry) throw new Error(`找不到文件: ${key}`);
    if (entry.error) throw new Error(`${entry.label}编译失败：${entry.error}`);

    const mod = { exports: {} as any };
    moduleCache.set(key, mod);
    const localRequire = (spec: string): any => {
      if (spec === 'react') return React;
      if (spec === 'react/jsx-runtime' || spec === 'react/jsx-dev-runtime') return jsxRuntime;
      if (spec === 'react-dom') return ReactDOM;
      if (spec === 'react-router' || spec === 'react-router-dom') return RouterDOM;
      if (spec === 'runtime' || spec === '@platform/runtime') return runtimeModule;
      return loadModule(resolveShared(entry.from, spec));
    };

    try {
      const fn = new Function('require', 'module', 'exports', `${entry.code}\n//# sourceURL=${key}`);
      fn(localRequire, mod, mod.exports);
    } catch (err) {
      moduleCache.delete(key);
      throw new Error(`${entry.label}执行出错：${errorText(err)}`);
    }
    return mod.exports;
  }

  function unwrapComponent(raw: any, label: string): AnyComponent {
    let candidate = raw;
    if (candidate && typeof candidate === 'object' && 'default' in candidate) {
      candidate = candidate.default;
    }
    if (typeof candidate === 'function') return candidate as AnyComponent;
    if (candidate && typeof candidate === 'object' && candidate.$$typeof) return candidate as AnyComponent;
    throw new Error(`${label}必须导出一个 React 组件（module.exports = 组件）`);
  }

  return {
    getPage: (id: string) => {
      const cached = pageCache.get(id);
      if (cached) return cached;
      const entry = pages.get(id);
      if (!entry) throw new Error(`找不到页面: ${id}`);
      const component = unwrapComponent(loadModule(`page:${id}`), entry.label);
      pageCache.set(id, component);
      return component;
    },
  };
}
