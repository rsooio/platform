import { startApp } from './app.tsx';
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

async function main(): Promise<void> {
  try {
    const res = await fetch('/__platform/bootstrap', { cache: 'no-store' });
    if (!res.ok) throw new Error(`加载数据中心失败：HTTP ${res.status}`);
    const data = (await res.json()) as BootstrapData;
    startApp(data);
  } catch (err) {
    showFatal(err instanceof Error ? err.stack || err.message : String(err));
  }
}

void main();
