import { createHashLoader, runtimeExports } from './loader.ts';
import type { BootstrapData, CodeObject } from './types.ts';
import './styles.css';

const root = document.getElementById('app')!;

function showFatal(message: string): void {
  root.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'page';
  const title = document.createElement('h1');
  title.textContent = '应用启动失败';
  const pre = document.createElement('pre');
  pre.className = 'error-box';
  pre.textContent = message;
  box.append(title, pre);
  root.append(box);
}

async function fetchJson(path: string): Promise<any> {
  const res = await fetch(path, { cache: 'no-store' });
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    throw new Error((data && data.error) || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

function pickFunction(exports: any): ((...args: any[]) => any) | null {
  if (typeof exports === 'function') return exports;
  if (exports && typeof exports.default === 'function') return exports.default;
  if (exports && typeof exports.main === 'function') return exports.main;
  return null;
}

function packageVersion(pkg: any): string {
  const snapshots = Array.isArray(pkg?.snapshots) ? pkg.snapshots : [];
  return `${pkg?.workingRoot ?? ''}:${snapshots
    .map((item: any) => `${item.id}:${item.name}:${item.hash}`)
    .join(',')}`;
}

/**
 * 静态前端的 fetch 拦截：把 http(s)://<appKey>/... 解析到已连接的后端运行时，
 * 由后端运行时执行接口；未连接后端运行时直接返回 503。
 */
function installFetchBridge(
  evalContext: { user?: string | null; tenant?: string | null },
  allowedTargets: Set<string>,
): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (/^https?:\/\//i.test(raw)) {
        const url = new URL(raw);
        const host = url.hostname;
        if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(host) && host !== 'localhost') {
          if (!allowedTargets.has(host)) {
            return new Response(JSON.stringify({ error: `应用未依赖 ${host}，无法访问` }), {
              status: 403,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            });
          }
          let runtimeUrl = '';
          try {
            const listed = await fetchJson(
              `/__platform/runtimes?kind=backend&appKey=${encodeURIComponent(host)}`,
            );
            const runtimes = Array.isArray(listed?.runtimes) ? listed.runtimes : [];
            runtimeUrl = runtimes.length ? String(runtimes[runtimes.length - 1].url || '').replace(/\/+$/, '') : '';
          } catch {
            runtimeUrl = '';
          }
          if (!runtimeUrl) {
            return new Response(JSON.stringify({ error: `未连接后端运行时: ${host}` }), {
              status: 503,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            });
          }
          const headers = new Headers(init?.headers ?? undefined);
          if (evalContext.user) headers.set('x-user', evalContext.user);
          if (evalContext.tenant) headers.set('x-tenant', evalContext.tenant);
          return await originalFetch(`${runtimeUrl}${url.pathname}${url.search}`, { ...init, headers });
        }
      }
    } catch {
      // fall through to original fetch
    }
    return originalFetch(input as RequestInfo, init);
  }) as typeof window.fetch;
}

async function main(): Promise<void> {
  try {
    const match = window.location.pathname.match(/^\/__preview\/([^/]+)\/([^/]+)/);
    if (!match) throw new Error(`预览地址无效: ${window.location.pathname}`);
    const appKey = decodeURIComponent(match[1]);
    const frontendKey = decodeURIComponent(match[2]);
    const segments = window.location.pathname.split('/').slice(1, 4);
    const basename = `/${segments.join('/')}`;
    const params = new URLSearchParams(window.location.search);
    const evalContext = {
      user: params.get('user') || null,
      tenant: params.get('tenant') || null,
      headers: {} as Record<string, string>,
    };

    const pkg = await fetchJson(`/__platform/runtime/package/${encodeURIComponent(appKey)}`);
    const initialVersion = packageVersion(pkg);
    const working = await fetchJson(
      `/__platform/runtime/snapshots/${encodeURIComponent(pkg.workingRoot)}`,
    );
    const workingApp = working?.manifest?.apps?.[appKey];
    if (!workingApp) throw new Error(`快照中不存在应用: ${appKey}`);

    // flag 脚本由浏览器本地执行：随配置包下发，不依赖前端运行时进程
    const flagLoader = createHashLoader(
      { objects: working.objects as Record<string, CodeObject>, graph: working.manifest.graph },
      runtimeExports,
    );
    const flagExports = flagLoader.load(workingApp.scripts.flag);
    const flagFn = pickFunction(flagExports);
    if (!flagFn) throw new Error('flag 脚本未导出函数');
    const raw = await flagFn.call(flagExports, { ...evalContext, appKey });

    let selected = working;
    if (!(raw === null || raw === undefined || raw === '' || raw === 'latest' || raw === 'default' || raw === 'working')) {
      if (typeof raw !== 'string') throw new Error('flag 脚本必须返回快照名称、哈希或 id');
      const snapshots: any[] = Array.isArray(pkg.snapshots) ? pkg.snapshots : [];
      const meta = snapshots.find((item) => item.name === raw || item.hash === raw || item.id === raw);
      let selectedHash = '';
      if (meta) selectedHash = String(meta.hash);
      else if (/^[0-9a-f]{64}$/.test(raw)) selectedHash = raw;
      else throw new Error(`flag 选中的快照不存在: ${raw}`);
      if (selectedHash !== String(working.hash)) {
        selected = await fetchJson(`/__platform/runtime/snapshots/${encodeURIComponent(selectedHash)}`);
      }
    }

    const manifest = selected.manifest;
    const appManifest = manifest.apps[appKey];
    if (!appManifest) throw new Error(`快照中不存在应用: ${appKey}`);
    const frontend = appManifest.frontends.find((item: any) => item.key === frontendKey);
    if (!frontend) throw new Error(`前端应用不存在: ${frontendKey}`);

    const data: BootstrapData = {
      app: { key: appManifest.key, title: appManifest.title },
      frontend: { key: frontend.key, title: frontend.title },
      snapshot: String(selected.hash),
      workingRoot: String(pkg.workingRoot),
      evalContext,
      pages: frontend.pages.map((page: any) => ({
        id: page.id,
        name: page.name,
        route: page.route,
        title: page.title,
        entry: page.entry,
      })),
      bootstrapHash: frontend.bootstrap,
      objects: selected.objects,
      graph: manifest.graph,
    };

    const allowedTargets = new Set<string>([appKey, ...(appManifest.dependencies ?? [])]);
    installFetchBridge(evalContext, allowedTargets);

    const loader = createHashLoader(data, runtimeExports);
    const frontendConfig = {
      app: data.app,
      frontend: data.frontend,
      snapshot: data.snapshot,
      evalContext: data.evalContext,
      pages: data.pages,
      basename,
      load: (hash: string) => loader.load(hash),
      loadPage: (pageOrRef: any) => {
        const page =
          typeof pageOrRef === 'string'
            ? data.pages.find((item) => item.id === pageOrRef || item.entry === pageOrRef)
            : pageOrRef;
        if (!page) throw new Error(`找不到页面: ${String(pageOrRef)}`);
        return loader.loadComponent(page.entry, `页面「${page.route || page.id}」`);
      },
    };
    const bootstrapExports = loader.load(data.bootstrapHash);
    const fn = pickFunction(bootstrapExports);
    if (!fn) throw new Error('前端 bootstrap 脚本未导出函数');
    await fn.call(bootstrapExports, frontendConfig);

    try {
      const events = new EventSource('/__platform/events');
      events.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg && msg.version && msg.version !== initialVersion) {
            events.close();
            window.location.reload();
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
  } catch (err) {
    showFatal(err instanceof Error ? err.stack || err.message : String(err));
  }
}

void main();
