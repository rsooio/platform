import { createAppContext } from './app.tsx';
import { createHashLoader, runtimeExports } from './loader.ts';
import type { BootstrapData } from './types.ts';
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

/**
 * 预览中的 fetch 拦截：把 http(s)://<appKey>/... 改写到前端运行时的
 * /__runtime/fetch/<appKey>/...，由前端运行时转发到已连接的后端运行时。
 */
function installFetchBridge(evalContext: { user?: string | null; tenant?: string | null }): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (/^https?:\/\//i.test(raw)) {
        const url = new URL(raw);
        const host = url.hostname;
        if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(host) && host !== 'localhost') {
          const target = `/__runtime/fetch/${encodeURIComponent(host)}${url.pathname}${url.search}`;
          const headers = new Headers(init?.headers ?? undefined);
          if (evalContext.user) headers.set('x-user', evalContext.user);
          if (evalContext.tenant) headers.set('x-tenant', evalContext.tenant);
          return originalFetch(target, { ...init, headers });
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
    const user = params.get('user') ?? '';
    const tenant = params.get('tenant') ?? '';
    const query = new URLSearchParams({ app: appKey, frontend: frontendKey });
    if (user) query.set('user', user);
    if (tenant) query.set('tenant', tenant);
    const res = await fetch(`/__runtime/bootstrap?${query.toString()}`, { cache: 'no-store' });
    if (!res.ok) {
      const text = await res.text();
      let message = text;
      try {
        const data = JSON.parse(text);
        if (data && typeof data.error === 'string') message = data.error;
      } catch {
        // ignore
      }
      throw new Error(`加载应用配置失败（HTTP ${res.status}）：${message}`);
    }
    const data = (await res.json()) as BootstrapData;
    installFetchBridge(data.evalContext);
    const loader = createHashLoader(data, runtimeExports);
    const { ctx } = createAppContext(data, loader, { basename });
    const bootstrapExports = loader.load(data.bootstrapHash);
    const fn =
      typeof bootstrapExports === 'function'
        ? bootstrapExports
        : bootstrapExports && typeof bootstrapExports.default === 'function'
          ? bootstrapExports.default
          : bootstrapExports && typeof bootstrapExports.main === 'function'
            ? bootstrapExports.main
            : null;
    if (typeof fn !== 'function') throw new Error('前端 bootstrap 脚本未导出函数');
    await fn.call(bootstrapExports, ctx);

    const initialVersion = data.workingRoot;
    try {
      const events = new EventSource('/__runtime/events');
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
