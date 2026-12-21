import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../seed-src/server/store.ts';
import { SnapshotService } from '../seed-src/server/snapshot.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const seedRoot = path.resolve(import.meta.dirname, '../seed-src');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(repoRoot, 'data');
const storeFile = path.join(dataDir, 'store.json');

function walk(dir: string, prefix: string, out: Map<string, string>): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walk(full, rel, out);
    } else if (/\.(ts|tsx|js|jsx|css|html|json)$/.test(entry.name)) {
      out.set(rel, fs.readFileSync(full, 'utf8'));
    }
  }
}

if (fs.existsSync(storeFile)) {
  try {
    const data = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
    const records = Array.isArray(data?.records) ? data.records : [];
    const cleaned = records.filter(
      (rec: any) => rec?.type !== 'platform' && !(rec?.type === 'app' && rec?.name === 'runtime'),
    );
    if (cleaned.length !== records.length) {
      fs.writeFileSync(storeFile, JSON.stringify({ records: cleaned }, null, 2));
    }
  } catch {
    // ignore malformed store; Store will report errors
  }
}

const seedFiles = new Map<string, string>();
walk(path.join(seedRoot, 'server'), 'server', seedFiles);
walk(path.join(seedRoot, 'admin'), 'admin', seedFiles);

fs.mkdirSync(dataDir, { recursive: true });
const store = new Store(storeFile);

const platformBootstraps = {
  platform: 'platform/server/entry.ts',
  runtime: 'platform/server/runtime/main.ts',
};
const platformApp = store.find('app', 'platform');
if (!platformApp) {
  store.save({
    type: 'app',
    name: 'platform',
    config: { title: 'Platform', dependencies: [], bootstraps: platformBootstraps },
    code: '',
  });
} else if (!platformApp.config?.bootstraps) {
  const nextConfig = { ...platformApp.config };
  delete nextConfig.bootstrap;
  nextConfig.bootstraps = platformBootstraps;
  store.save({
    id: platformApp.id,
    type: 'app',
    name: platformApp.name,
    config: nextConfig,
    code: platformApp.code,
  });
}
const adminBootstrapFile = path.join(seedRoot, 'admin-bootstrap.tsx');
const adminBootstrap = fs.readFileSync(adminBootstrapFile, 'utf8');
if (!store.list('frontend').some((rec) => rec.appKey === 'platform' && rec.name === 'admin')) {
  store.save({
    type: 'frontend',
    appKey: 'platform',
    name: 'admin',
    config: { title: '管理后台' },
    code: '',
    bootstrap: adminBootstrap,
  });
}

const existingModules = new Set(store.list('module').map((rec) => rec.name));
for (const [rel, code] of seedFiles) {
  const name = `platform/${rel}`;
  if (existingModules.has(name)) continue;
  store.save({ type: 'module', name, config: {}, code });
}

interface EndpointMeta {
  name: string;
  method: string;
  path: string;
  file: string;
}

const endpointMeta = JSON.parse(
  fs.readFileSync(path.join(seedRoot, 'endpoints/index.json'), 'utf8'),
) as EndpointMeta[];
for (const meta of endpointMeta) {
  const exists = store
    .list('endpoint')
    .some((rec) => rec.appKey === 'platform' && rec.config?.method === meta.method && rec.config?.path === meta.path);
  if (exists) continue;
  const code = fs.readFileSync(path.join(seedRoot, 'endpoints', meta.file), 'utf8');
  store.save({
    type: 'endpoint',
    appKey: 'platform',
    config: { method: meta.method, path: meta.path },
    code,
  });
}

interface PageMeta {
  route: string;
  title: string;
  file: string;
}

const pageMeta = JSON.parse(
  fs.readFileSync(path.join(seedRoot, 'pages/index.json'), 'utf8'),
) as PageMeta[];
for (const meta of pageMeta) {
  const exists = store
    .list('page')
    .some((rec) => rec.appKey === 'platform' && rec.frontend === 'admin' && rec.config?.route === meta.route);
  if (exists) continue;
  const code = fs.readFileSync(path.join(seedRoot, 'pages', meta.file), 'utf8');
  store.save({
    type: 'page',
    appKey: 'platform',
    frontend: 'admin',
    config: { route: meta.route, title: meta.title },
    code,
  });
}

const snapshots = new SnapshotService(store, dataDir);
const working = snapshots.refreshWorking();
console.log(
  `[bootstrap] 平台应用初始快照已生成: ${working.root.slice(0, 12)} (${seedFiles.size} 个模块, ${endpointMeta.length} 个接口, ${pageMeta.length} 个页面)`,
);
