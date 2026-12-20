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

interface Entry extends CompiledModule {
  id: string;
  label: string;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 浏览器端 CJS 模块系统。
 * 页面和组件的源码已在服务端由 esbuild 编译为 CJS，这里按名称注册并按 require 规则动态加载：
 *   require('react') / require('react-dom') / require('react-router-dom') / require('runtime')
 *   require('component:Name') 或 require('./Name') 引用其他组件
 */
export function createLoader(
  data: Pick<BootstrapData, 'pages' | 'components'>,
  runtimeModule: RuntimeExports = runtimeExports,
): ModuleLoader {
  const entries = new Map<string, Entry>();
  for (const page of data.pages) {
    entries.set(`page:${page.name}`, { ...page, id: `page:${page.name}`, label: '页面' });
  }
  for (const component of data.components) {
    entries.set(`component:${component.name}`, {
      ...component,
      id: `component:${component.name}`,
      label: '组件',
    });
  }

  const moduleCache = new Map<string, { exports: any }>();
  const componentCache = new Map<string, AnyComponent>();

  function resolveRelative(spec: string): string {
    const name = spec
      .replace(/^\.\//, '')
      .replace(/^\.\.\//, '')
      .replace(/\.(jsx?|tsx?)$/, '');
    return `component:${name}`;
  }

  function loadModule(id: string): any {
    const cached = moduleCache.get(id);
    if (cached) return cached.exports;
    const entry = entries.get(id);
    if (!entry) {
      throw new Error(`找不到${id.startsWith('component:') ? '组件' : '页面'}: ${id.replace(/^[^:]+:/, '')}`);
    }
    if (entry.error) {
      throw new Error(`${entry.label}「${entry.name}」编译失败：${entry.error}`);
    }

    const mod = { exports: {} as any };
    moduleCache.set(id, mod);
    const localRequire = (spec: string): any => {
      if (spec === 'react') return React;
      if (spec === 'react/jsx-runtime' || spec === 'react/jsx-dev-runtime') return jsxRuntime;
      if (spec === 'react-dom') return ReactDOM;
      if (spec === 'react-router' || spec === 'react-router-dom') return RouterDOM;
      if (spec === 'runtime' || spec === '@platform/runtime') return runtimeModule;
      if (spec.startsWith('component:')) return loadModule(`component:${spec.slice('component:'.length)}`);
      if (spec.startsWith('./') || spec.startsWith('../')) return loadModule(resolveRelative(spec));
      throw new Error(`模块「${entry.name}」无法加载 "${spec}"，可用的模块: react、react-router-dom、runtime、component:名称`);
    };

    try {
      const fn = new Function('require', 'module', 'exports', `${entry.code}\n//# sourceURL=${id}`);
      fn(localRequire, mod, mod.exports);
    } catch (err) {
      moduleCache.delete(id);
      throw new Error(`${entry.label}「${entry.name}」执行出错：${errorText(err)}`);
    }
    return mod.exports;
  }

  function unwrapComponent(raw: any, label: string, name: string): AnyComponent {
    let candidate = raw;
    if (candidate && typeof candidate === 'object' && 'default' in candidate) {
      candidate = candidate.default;
    }
    if (typeof candidate === 'function') return candidate as AnyComponent;
    if (candidate && typeof candidate === 'object' && candidate.$$typeof) return candidate as AnyComponent;
    throw new Error(`${label}「${name}」必须导出一个 React 组件（module.exports = 组件 或 export default 组件）`);
  }

  function loadComponent(id: string): AnyComponent {
    const cached = componentCache.get(id);
    if (cached) return cached;
    const entry = entries.get(id);
    if (!entry) throw new Error(`找不到组件: ${id.replace(/^[^:]+:/, '')}`);
    const component = unwrapComponent(loadModule(id), entry.label, entry.name);
    componentCache.set(id, component);
    return component;
  }

  return {
    getPage: (name: string) => loadComponent(`page:${name}`),
    getComponent: (name: string) => loadComponent(`component:${name}`),
  };
}
