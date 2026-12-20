import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as RouterDOM from 'react-router-dom';
import * as jsxRuntime from 'react/jsx-runtime';
import * as runtime from './runtime.ts';
import type { BootstrapData, CompiledModule } from './types.ts';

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
  getPage(name: string): AnyComponent;
  getComponent(name: string): AnyComponent;
}

interface Entry extends CompiledModule {}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 浏览器端 CJS 模块系统。
 * 页面和组件都是前端文件空间里的文件，name 为文件路径；
 * 源码已在服务端由 esbuild 编译为 CJS，这里按虚拟文件系统规则解析 require。
 */
export function createLoader(
  data: Pick<BootstrapData, 'pages' | 'components'>,
  runtimeModule: RuntimeExports = runtimeExports,
): ModuleLoader {
  const entries = new Map<string, Entry>();
  for (const page of data.pages) entries.set(page.name, page);
  for (const component of data.components) entries.set(component.name, component);

  const moduleCache = new Map<string, { exports: any }>();
  const componentCache = new Map<string, AnyComponent>();

  function resolveFile(from: string, spec: string): string {
    const parts: string[] = [];
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
      if (dir) parts.push(...dir.split('/'));
      for (const seg of spec.split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') {
          if (parts.length === 0) throw new Error(`require 路径越界: "${spec}"（来自 ${from}）`);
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
      : [`${base}.jsx`, `${base}.js`, base, `${base}/index.jsx`, `${base}/index.js`];
    for (const candidate of candidates) {
      if (entries.has(candidate)) return candidate;
    }
    throw new Error(`无法解析模块 "${spec}"（来自 ${from}）`);
  }

  function loadModule(id: string): any {
    const cached = moduleCache.get(id);
    if (cached) return cached.exports;
    const entry = entries.get(id);
    if (!entry) throw new Error(`找不到文件: ${id}`);
    if (entry.error) throw new Error(`文件「${entry.name}」编译失败：${entry.error}`);

    const mod = { exports: {} as any };
    moduleCache.set(id, mod);
    const localRequire = (spec: string): any => {
      if (spec === 'react') return React;
      if (spec === 'react/jsx-runtime' || spec === 'react/jsx-dev-runtime') return jsxRuntime;
      if (spec === 'react-dom') return ReactDOM;
      if (spec === 'react-router' || spec === 'react-router-dom') return RouterDOM;
      if (spec === 'runtime' || spec === '@platform/runtime') return runtimeModule;
      return loadModule(resolveFile(id, spec));
    };

    try {
      const fn = new Function('require', 'module', 'exports', `${entry.code}\n//# sourceURL=${id}`);
      fn(localRequire, mod, mod.exports);
    } catch (err) {
      moduleCache.delete(id);
      throw new Error(`文件「${entry.name}」执行出错：${errorText(err)}`);
    }
    return mod.exports;
  }

  function unwrapComponent(raw: any, name: string): AnyComponent {
    let candidate = raw;
    if (candidate && typeof candidate === 'object' && 'default' in candidate) {
      candidate = candidate.default;
    }
    if (typeof candidate === 'function') return candidate as AnyComponent;
    if (candidate && typeof candidate === 'object' && candidate.$$typeof) return candidate as AnyComponent;
    throw new Error(`文件「${name}」必须导出一个 React 组件（module.exports = 组件 或 export default 组件）`);
  }

  function loadComponent(id: string): AnyComponent {
    const cached = componentCache.get(id);
    if (cached) return cached;
    const entry = entries.get(id);
    if (!entry) throw new Error(`找不到文件: ${id}`);
    const component = unwrapComponent(loadModule(id), entry.name);
    componentCache.set(id, component);
    return component;
  }

  return {
    getPage: (name: string) => loadComponent(name),
    getComponent: (name: string) => loadComponent(name),
  };
}
