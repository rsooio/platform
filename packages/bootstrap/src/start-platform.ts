import fs from 'node:fs';
import path from 'node:path';
import { NetworkRuntime } from '../../runtime/src/runtime.ts';

interface CodeObject {
  name: string;
  code: string;
}

interface Manifest {
  apps: Record<string, { bootstraps?: Record<string, string> }>;
}

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(repoRoot, 'data');
const objectsDir = path.join(dataDir, 'objects');
const pointerFile = path.join(dataDir, 'bootstrap.json');

function readRawObject(hash: string): unknown {
  const file = path.join(objectsDir, `${hash}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readCodeObject(hash: string): CodeObject {
  return readRawObject(hash) as CodeObject;
}

if (!fs.existsSync(pointerFile)) {
  throw new Error('初始快照不存在，请先运行 npm run build');
}

const pointer = JSON.parse(fs.readFileSync(pointerFile, 'utf8')) as { appKey?: string; root: string };
const appKey = process.env.BOOTSTRAP_APP || pointer.appKey || 'platform';
const bootstrapName = process.env.BOOTSTRAP_NAME || 'platform';
const manifest = readRawObject(pointer.root) as Manifest;
const app = manifest.apps?.[appKey];
const bootstrapHash = app?.bootstraps?.[bootstrapName];
if (!bootstrapHash) {
  throw new Error(`应用 ${appKey} 没有 bootstrap ${bootstrapName}`);
}
const bootstrapObject = readCodeObject(bootstrapHash);

const runtime = new NetworkRuntime({
  env: ['node', 'import', 'development'],
  packages: {
    hono: 'npm:hono@5.0.3',
    '@hono/node-server': 'npm:@hono/node-server@2.1.13',
  },
  hostModules: ['esbuild', 'ws', 'node-cron'],
});

const bootstrapExports = await runtime.evaluate(bootstrapObject.code, {
  identifier: `self://${appKey}/${bootstrapName}.js`,
});
const start = bootstrapExports.default ?? bootstrapExports.start;
if (typeof start !== 'function') {
  throw new Error(`应用 ${appKey} 的 bootstrap ${bootstrapName} 未导出默认启动函数`);
}

const handle = (await start({ appKey, root: pointer.root, dataDir })) as
  | { host?: string; port?: number; close?: () => void }
  | undefined;
console.log(`应用 ${appKey} 的 bootstrap ${bootstrapName} 已由 runtime 启动（快照 ${pointer.root.slice(0, 12)}）`);
if (handle?.host && handle?.port) {
  console.log(`  http://${handle.host}:${handle.port}`);
}

const shutdown = () => {
  if (typeof handle?.close === 'function') handle.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
