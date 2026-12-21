import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as RouterDOM from 'react-router-dom';
import * as jsxRuntime from 'react/jsx-runtime';
import type { BootstrapData, CodeObject } from './types.ts';

export type RuntimeExports = {
  h: typeof React.createElement;
  React: typeof React;
};

export const runtimeExports: RuntimeExports = {
  h: React.createElement,
  React,
};

type AnyComponent = React.ComponentType<any>;

export interface HashLoader {
  load(hash: string): any;
  loadComponent(hash: string, label?: string): AnyComponent;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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

/**
 * 浏览器端 CJS 模块加载器：模块注册表以内容 hash 为 key，
 * require 通过快照依赖图（graph[hash][spec] -> 目标 hash）解析。
 */
export function createHashLoader(
  data: Pick<BootstrapData, 'objects' | 'graph'>,
  runtimeModule: RuntimeExports = runtimeExports,
): HashLoader {
  const cache = new Map<string, { exports: any }>();

  function load(hash: string): any {
    const cached = cache.get(hash);
    if (cached) return cached.exports;
    const object: CodeObject | undefined = data.objects[hash];
    if (!object) throw new Error(`找不到模块: ${hash.slice(0, 12)}`);
    if (object.error) throw new Error(`文件「${object.name}」编译失败：${object.error}`);
    const mod = { exports: {} as any };
    cache.set(hash, mod);
    const localRequire = (spec: string): any => {
      if (spec === 'react') return React;
      if (spec === 'react/jsx-runtime' || spec === 'react/jsx-dev-runtime') return jsxRuntime;
      if (spec === 'react-dom') return ReactDOM;
      if (spec === 'react-dom/client') return ReactDOMClient;
      if (spec === 'react-router' || spec === 'react-router-dom') return RouterDOM;
      if (spec === 'runtime' || spec === '@platform/runtime') return runtimeModule;
      if (spec === 'db') throw new Error('前端代码不能直接加载 db');
      const target = data.graph[hash]?.[spec];
      if (!target) throw new Error(`无法解析模块依赖 "${spec}"（来自 ${object.name}）`);
      return load(target);
    };
    try {
      const fn = new Function(
        'require',
        'module',
        'exports',
        `${object.code}\n//# sourceURL=runtime/${object.name}`,
      );
      fn(localRequire, mod, mod.exports);
    } catch (err) {
      cache.delete(hash);
      throw new Error(`文件「${object.name}」执行出错：${errorText(err)}`);
    }
    return mod.exports;
  }

  return {
    load,
    loadComponent: (hash: string, label = '页面') => unwrapComponent(load(hash), label),
  };
}
