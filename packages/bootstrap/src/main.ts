import fs from 'node:fs';
import path from 'node:path';
import { NetworkRuntime } from '../../evaluate/src/runtime.ts';

interface PlatformManifest {
  kind: 'platform-manifest';
  entries: { server: string; admin: string; adminHtml: string };
}

interface CodeObject {
  name: string;
  code: string;
}

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(repoRoot, 'data');
const objectsDir = path.join(dataDir, 'objects');
const pointerFile = path.join(dataDir, 'platform.json');

function readObject(hash: string): CodeObject {
  const file = path.join(objectsDir, `${hash}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as CodeObject;
}

if (!fs.existsSync(pointerFile)) {
  throw new Error('平台初始快照不存在，请先运行 npm run build');
}

const pointer = JSON.parse(fs.readFileSync(pointerFile, 'utf8')) as { root: string };
const manifest = JSON.parse(readObject(pointer.root).code) as PlatformManifest;
const serverObject = readObject(manifest.entries.server);

const runtime = new NetworkRuntime({
  env: ['node', 'import', 'development'],
  packages: {
    hono: 'npm:hono@5.0.3',
    '@hono/node-server': 'npm:@hono/node-server@2.1.13',
  },
  hostModules: ['esbuild', 'ws', 'node-cron'],
});

const serverExports = await runtime.evaluate(serverObject.code, {
  identifier: 'self://platform/server.js',
});
const startPlatform = serverExports.startPlatform;
if (typeof startPlatform !== 'function') {
  throw new Error('平台服务端入口未导出 startPlatform');
}

const platform = (await startPlatform({ dataDir })) as {
  host: string;
  port: number;
  close: () => void;
};
const base = `http://${platform.host}:${platform.port}`;
console.log('Platform 配置中心已启动（由 evaluate 运行时自举）');
console.log(`  管理后台:  ${base}/admin`);
console.log(`  平台快照:  ${pointer.root.slice(0, 12)}`);

const shutdown = () => {
  platform.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
