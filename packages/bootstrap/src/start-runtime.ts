import { NetworkRuntime } from '../../runtime/src/runtime.ts';

const platformUrl = (process.env.PLATFORM_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const runtime = new NetworkRuntime({
  env: ['node', 'import', 'development'],
  packages: {
    hono: 'npm:hono@5.0.3',
    '@hono/node-server': 'npm:@hono/node-server@2.1.13',
  },
  hostModules: ['esbuild', 'ws', 'node-cron'],
});

const specifier = `${platformUrl}/__platform/runtime/bootstrap/runtime`;
let bootstrapExports: Record<string, unknown> | null = null;
for (;;) {
  try {
    bootstrapExports = await runtime.import(specifier);
    break;
  } catch (err) {
    console.error(
      `[bootstrap] 从平台加载 runtime bootstrap 失败，2 秒后重试: ${err instanceof Error ? err.message : String(err)}`,
    );
    await sleep(2000);
  }
}
const start = bootstrapExports?.default ?? bootstrapExports?.start;
if (typeof start !== 'function') {
  throw new Error('runtime bootstrap 未导出默认启动函数');
}
const handle = (await start({ platformUrl })) as
  | { host?: string; port?: number; close?: () => void }
  | undefined;

const shutdown = () => {
  if (typeof handle?.close === 'function') handle.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
