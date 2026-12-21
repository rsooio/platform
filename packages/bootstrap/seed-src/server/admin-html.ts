const ADMIN_IMPORT_MAP = {
  imports: {
    react: 'https://esm.sh/react@18.3.1',
    'react/jsx-runtime': 'https://esm.sh/react@18.3.1/jsx-runtime',
    'react/jsx-dev-runtime': 'https://esm.sh/react@18.3.1/jsx-dev-runtime',
    'react-dom': 'https://esm.sh/react-dom@18.3.1?external=react',
    'react-dom/client': 'https://esm.sh/react-dom@18.3.1/client?external=react',
    'react-router': 'https://esm.sh/react-router@6.30.6?external=react',
    'react-router-dom': 'https://esm.sh/react-router-dom@6.30.6?external=react,react-dom',
    'lucide-react': 'https://esm.sh/lucide-react@1.94.0?external=react',
  },
};

export function renderAdminHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Platform 管理后台</title>
    <script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
    <style>
      html, body, #root { height: 100%; }
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
        -webkit-font-smoothing: antialiased;
      }
    </style>
    <script type="importmap">${JSON.stringify(ADMIN_IMPORT_MAP)}</script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/admin/runtime.js"></script>
  </body>
</html>
`;
}

export function renderAdminRuntime(): string {
  return `import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as RouterDOM from 'react-router-dom';
import * as Router from 'react-router';
import * as jsxRuntime from 'react/jsx-runtime';
import * as LucideReact from 'lucide-react';

const runtimeModule = { h: React.createElement, React };
const externals = {
  react: React,
  'react/jsx-runtime': jsxRuntime,
  'react/jsx-dev-runtime': jsxRuntime,
  'react-dom': ReactDOM,
  'react-dom/client': ReactDOMClient,
  'react-router': Router,
  'react-router-dom': RouterDOM,
  'lucide-react': LucideReact,
  runtime: runtimeModule,
  '@platform/runtime': runtimeModule,
};

function createHashLoader(bundle) {
  const cache = new Map();
  function load(hash) {
    const cached = cache.get(hash);
    if (cached) return cached.exports;
    const object = bundle.objects[hash];
    if (!object) throw new Error('找不到模块: ' + hash.slice(0, 12));
    if (object.error) throw new Error('文件「' + object.name + '」编译失败：' + object.error);
    const mod = { exports: {} };
    cache.set(hash, mod);
    const localRequire = (spec) => {
      if (Object.prototype.hasOwnProperty.call(externals, spec)) return externals[spec];
      if (spec === 'db') throw new Error('管理后台不能加载 db');
      const target = bundle.manifest.graph && bundle.manifest.graph[hash] && bundle.manifest.graph[hash][spec];
      if (!target) throw new Error('无法解析模块依赖 "' + spec + '"（来自 ' + object.name + '）');
      return load(target);
    };
    try {
      const fn = new Function(
        'require',
        'module',
        'exports',
        object.code + '\\n//# sourceURL=admin/' + object.name,
      );
      fn(localRequire, mod, mod.exports);
    } catch (err) {
      cache.delete(hash);
      throw err;
    }
    return mod.exports;
  }
  function unwrapComponent(raw, label) {
    let candidate = raw;
    if (candidate && typeof candidate === 'object' && 'default' in candidate) candidate = candidate.default;
    if (typeof candidate === 'function') return candidate;
    if (candidate && typeof candidate === 'object' && candidate.$$typeof) return candidate;
    throw new Error(label + '必须导出一个 React 组件');
  }
  return {
    load,
    loadComponent: (hash, label) => unwrapComponent(load(hash), label || '页面'),
  };
}

async function fetchJson(path) {
  const res = await fetch(path, { cache: 'no-store' });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) throw new Error((data && data.error) || '请求失败 (' + res.status + ')');
  return data;
}

async function main() {
  const pkg = await fetchJson('/__platform/runtime/package/platform');
  const bundle = await fetchJson('/__platform/runtime/snapshots/' + encodeURIComponent(pkg.workingRoot));
  const app = bundle.manifest.apps.platform;
  const frontend = app && app.frontends.find((item) => item.key === 'admin');
  if (!frontend) throw new Error('平台缺少 admin 前端');
  const loader = createHashLoader(bundle);
  const pages = frontend.pages.map((page) => ({
    id: page.id,
    name: page.name,
    route: page.route,
    title: page.title,
    entry: page.entry,
  }));
  const config = {
    app: { key: app.key, title: app.title },
    frontend: { key: frontend.key, title: frontend.title },
    snapshot: bundle.hash,
    workingRoot: pkg.workingRoot,
    evalContext: {},
    pages,
    basename: '/admin',
    load: (hash) => loader.load(hash),
    loadPage: (pageOrRef) => {
      const page =
        typeof pageOrRef === 'string'
          ? pages.find((item) => item.id === pageOrRef || item.entry === pageOrRef)
          : pageOrRef;
      if (!page) throw new Error('找不到页面: ' + String(pageOrRef));
      return loader.loadComponent(page.entry, '页面「' + (page.route || page.id) + '」');
    },
  };
  const bootstrapExports = loader.load(frontend.bootstrap);
  const fn =
    typeof bootstrapExports === 'function'
      ? bootstrapExports
      : bootstrapExports && typeof bootstrapExports.default === 'function'
        ? bootstrapExports.default
        : null;
  if (!fn) throw new Error('前端 bootstrap 脚本未导出函数');
  await fn.call(bootstrapExports, config);
}

main().catch((err) => {
  const root = document.getElementById('root');
  if (root) {
    const pre = document.createElement('pre');
    pre.style.cssText = 'padding:24px;color:#b91c1c;white-space:pre-wrap';
    pre.textContent = err && err.stack ? err.stack : String(err);
    root.innerHTML = '';
    root.appendChild(pre);
  }
  console.error(err);
});
`;
}
