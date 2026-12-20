import { startApp } from './app.tsx';
import type { BootstrapData } from './types.ts';
import './styles.css';

const root = document.getElementById('app')!;

function showFatal(message: string): void {
  root.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'page';
  const title = document.createElement('h1');
  title.textContent = '预览启动失败';
  const pre = document.createElement('pre');
  pre.className = 'error-box';
  pre.textContent = message;
  box.append(title, pre);
  root.append(box);
}

/**
 * 预览中的 fetch 拦截：把 http(s)://<appKey>/... 改写到
 * /__platform/preview/<当前应用>/__fetch/<appKey>/...，由平台校验依赖并执行对应后端应用的接口。
 * 带点号的域名（如外部 URL）按原样放行。
 */
function installFetchBridge(callerAppKey: string): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (/^https?:\/\//i.test(raw)) {
        const url = new URL(raw);
        const host = url.hostname;
        if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(host) && host !== 'localhost') {
          const target = `/__platform/preview/${encodeURIComponent(callerAppKey)}/__fetch/${encodeURIComponent(host)}${url.pathname}${url.search}`;
          return originalFetch(target, init);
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
    const base = `/__platform/preview/${encodeURIComponent(appKey)}/${encodeURIComponent(frontendKey)}`;
    const res = await fetch(`${base}/__bootstrap`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`加载应用配置失败：HTTP ${res.status}`);
    const data = (await res.json()) as BootstrapData;
    installFetchBridge(appKey);
    startApp(data, { basename: `/__preview/${appKey}/${frontendKey}` });
  } catch (err) {
    showFatal(err instanceof Error ? err.stack || err.message : String(err));
  }
}

void main();
