import { startApp } from './app.tsx';
import { setApiBase } from './runtime.ts';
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

async function main(): Promise<void> {
  try {
    const match = window.location.pathname.match(/^\/__preview\/([^/]+)/);
    if (!match) throw new Error(`预览地址无效: ${window.location.pathname}`);
    const appKey = decodeURIComponent(match[1]);
    const base = `/__platform/preview/${encodeURIComponent(appKey)}`;
    setApiBase(base);
    const res = await fetch(`${base}/__bootstrap`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`加载应用配置失败：HTTP ${res.status}`);
    const data = (await res.json()) as BootstrapData;
    startApp(data, { basename: `/__preview/${appKey}` });
  } catch (err) {
    showFatal(err instanceof Error ? err.stack || err.message : String(err));
  }
}

void main();
