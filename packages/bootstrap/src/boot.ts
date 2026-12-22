import path from 'node:path';
import { spawn } from 'node:child_process';
import { seedPlatform } from './seed.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

const seed = seedPlatform();
console.log(
  `[boot] seed 完成: ${seed.root.slice(0, 12)} (${seed.modules} 个模块, ${seed.endpoints} 个接口, ${seed.pages} 个页面)`,
);

const cli = path.join(repoRoot, 'packages/runtime/src/cli.ts');
const entry = path.join(seed.dataDir, 'files/platform/server/start.ts');
const child = spawn(
  process.execPath,
  [
    '--experimental-vm-modules',
    cli,
    '--package',
    'hono=npm:hono@5.0.3',
    '--package',
    '@hono/node-server=npm:@hono/node-server@2.1.13',
    '--host',
    'esbuild',
    '--host',
    'ws',
    '--host',
    'node-cron',
    entry,
  ],
  { stdio: 'inherit', env: process.env },
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    child.kill(signal);
  });
}
child.on('exit', (code) => {
  process.exit(code ?? 0);
});
