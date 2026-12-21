import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { transformSync } from 'esbuild';
import { PlatformError } from './types.ts';
import type { PlatformRecord } from './types.ts';
import type { Store } from './store.ts';
import { DEFAULT_CRON_BOOTSTRAP, DEFAULT_ENDPOINT_BOOTSTRAP, DEFAULT_FLAG_SCRIPT, DEFAULT_FRONTEND_BOOTSTRAP } from './scripts.ts';
import { compileAppBootstrap } from './build.ts';

export type Loader = 'js' | 'jsx' | 'ts' | 'tsx';

export interface CodeObject {
  name: string;
  code: string;
  error?: string;
}

export interface ManifestPage {
  id: string;
  name: string;
  route: string;
  title: string;
  entry: string;
}

export interface ManifestFrontend {
  key: string;
  title: string;
  bootstrap: string;
  pages: ManifestPage[];
}

export interface ManifestEndpoint {
  id: string;
  name: string;
  method: string;
  path: string;
  entry: string;
}

export interface ManifestCron {
  id: string;
  name: string;
  schedule: string;
  enabled: boolean;
  entry: string;
}

export interface ManifestApp {
  key: string;
  title: string;
  dependencies: string[];
  bootstraps?: Record<string, string>;
  frontends: ManifestFrontend[];
  endpoints: ManifestEndpoint[];
  crons: ManifestCron[];
  models: Array<{ id: string; name: string; config: Record<string, any> }>;
  scripts: { flag: string; endpointBootstrap: string; cronBootstrap: string };
}

export interface Manifest {
  kind: 'manifest';
  version: 1;
  modules: Record<string, string>;
  apps: Record<string, ManifestApp>;
  graph: Record<string, Record<string, string>>;
}

export interface SnapshotMeta {
  id: string;
  name: string;
  message?: string;
  hash: string;
  createdAt: number;
}

export interface RuntimePackage {
  appKey: string;
  app: { key: string; title: string; dependencies: string[] };
  workingRoot: string;
  snapshots: SnapshotMeta[];
  scripts: ManifestApp['scripts'];
}

export interface SnapshotBundle {
  hash: string;
  manifest: {
    modules: Record<string, string>;
    apps: Record<string, ManifestApp>;
    graph: Record<string, Record<string, string>>;
  };
  objects: Record<string, CodeObject>;
}

const EXTERNALS = new Set([
  'db',
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  'react-router',
  'react-router-dom',
  'runtime',
  '@platform/runtime',
]);

const compileCache = new Map<string, { code: string; error?: string }>();

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function fileLoader(file: string): Loader {
  if (file.endsWith('.tsx')) return 'tsx';
  if (file.endsWith('.ts')) return 'ts';
  if (file.endsWith('.jsx')) return 'jsx';
  return 'js';
}

function compileErrorText(err: any): string {
  if (Array.isArray(err?.errors) && err.errors.length) {
    return err.errors
      .map((e: any) => {
        const loc = e?.location ? `（第 ${e.location.line} 行，第 ${e.location.column + 1} 列）` : '';
        return `${e?.text ?? '编译错误'}${loc}`;
      })
      .join('；');
  }
  return err?.message || String(err);
}

export function compileCode(name: string, source: string, loader: Loader): { code: string; error?: string } {
  const key = `${loader}\u0000${source}`;
  const hit = compileCache.get(key);
  if (hit) return hit;
  let result: { code: string; error?: string };
  try {
    const out = transformSync(source, {
      loader,
      format: 'cjs',
      target: 'es2020',
      sourcefile: name,
      logLevel: 'silent',
      ...(loader === 'ts' ? {} : { jsx: 'automatic' as const }),
    });
    result = { code: out.code };
  } catch (err) {
    result = { code: '', error: compileErrorText(err) };
  }
  if (compileCache.size > 2000) compileCache.clear();
  compileCache.set(key, result);
  return result;
}

function requireSpecs(code: string): string[] {
  const specs = new Set<string>();
  const re = /\brequire\(\s*(["'])((?:\\.|(?!\1).)*)\1\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(code))) specs.add(match[2]);
  return [...specs];
}

function resolveModuleName(from: string, spec: string, pool: Set<string>): string | null {
  if (EXTERNALS.has(spec) || spec.startsWith('node:')) return null;
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  const parts: string[] = [];
  if (spec.startsWith('./') || spec.startsWith('../')) {
    if (dir) parts.push(...dir.split('/'));
    for (const seg of spec.split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') {
        if (parts.length === 0) return null;
        parts.pop();
      } else {
        parts.push(seg);
      }
    }
  } else {
    parts.push(...spec.replace(/^\/+/, '').split('/').filter((seg) => seg !== '' && seg !== '.'));
  }
  const base = parts.join('/');
  const hasExt = /\.(jsx?|tsx?)$/.test(base);
  const candidates = hasExt
    ? [base]
    : [
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.jsx`,
        base,
        `${base}/index.ts`,
        `${base}/index.tsx`,
        `${base}/index.js`,
        `${base}/index.jsx`,
      ];
  for (const candidate of candidates) {
    if (pool.has(candidate)) return candidate;
  }
  return null;
}

export class SnapshotService {
  private store: Store;
  private objectsDir: string;
  private snapshotsFile: string;
  private pointerFile: string;
  private snapshots: SnapshotMeta[] = [];
  private working: { root: string; manifest: Manifest } | null = null;

  constructor(store: Store, dataDir: string) {
    this.store = store;
    this.objectsDir = path.join(dataDir, 'objects');
    this.snapshotsFile = path.join(dataDir, 'snapshots.json');
    this.pointerFile = path.join(dataDir, 'bootstrap.json');
    fs.mkdirSync(this.objectsDir, { recursive: true });
    this.loadSnapshots();
  }

  private loadSnapshots(): void {
    if (!fs.existsSync(this.snapshotsFile)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.snapshotsFile, 'utf8'));
      if (Array.isArray(data?.snapshots)) {
        this.snapshots = data.snapshots.filter(
          (item: any) => item && typeof item.id === 'string' && typeof item.hash === 'string',
        );
      }
    } catch (err) {
      console.warn(`[snapshot] 快照文件解析失败: ${err instanceof Error ? err.message : err}`);
    }
  }

  private persistSnapshots(): void {
    const tmp = `${this.snapshotsFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ snapshots: this.snapshots }, null, 2));
    fs.renameSync(tmp, this.snapshotsFile);
  }

  private putObject(obj: unknown): string {
    const json = JSON.stringify(obj);
    const hash = sha256(json);
    const file = path.join(this.objectsDir, `${hash}.json`);
    if (!fs.existsSync(file)) {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, json);
      fs.renameSync(tmp, file);
    }
    return hash;
  }

  private getObject(hash: string): any {
    const file = path.join(this.objectsDir, `${hash}.json`);
    if (!fs.existsSync(file)) throw new PlatformError(404, `快照对象不存在: ${hash}`);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      throw new PlatformError(500, `快照对象损坏: ${hash}`);
    }
  }

  getCodeObject(hash: string): CodeObject {
    const obj = this.getObject(hash);
    return { name: String(obj?.name ?? ''), code: String(obj?.code ?? ''), ...(obj?.error ? { error: String(obj.error) } : {}) };
  }

  private persistWorkingRoot(root: string): void {
    let appKey = process.env.BOOTSTRAP_APP || 'platform';
    if (fs.existsSync(this.pointerFile)) {
      try {
        const current = JSON.parse(fs.readFileSync(this.pointerFile, 'utf8'));
        if (typeof current?.appKey === 'string' && current.appKey) appKey = current.appKey;
      } catch {
        // keep default
      }
    }
    const tmp = `${this.pointerFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ appKey, root }, null, 2));
    fs.renameSync(tmp, this.pointerFile);
  }

  refreshWorking(): { root: string; manifest: Manifest } {
    const compiled = this.buildManifest();
    this.working = compiled;
    this.persistWorkingRoot(compiled.root);
    return compiled;
  }

  getWorking(): { root: string; manifest: Manifest } {
    return this.working ?? this.refreshWorking();
  }

  private buildManifest(): { root: string; manifest: Manifest } {
    const pool = new Set(this.store.list('module').map((rec) => rec.name));
    const graph: Record<string, Record<string, string>> = {};
    const modules: Record<string, string> = {};
    const pendingDeps: Array<{ hash: string; code: string; from: string }> = [];

    const putCode = (name: string, source: string, loader: Loader, from: string): string => {
      const result = compileCode(name, source, loader);
      const obj: CodeObject = {
        name,
        code: result.code,
        ...(result.error ? { error: result.error } : {}),
      };
      const hash = this.putObject(obj);
      if (!graph[hash]) graph[hash] = {};
      pendingDeps.push({ hash, code: result.code, from });
      return hash;
    };

    const resolveGraph = (): void => {
      for (const unit of pendingDeps.splice(0)) {
        const deps: Record<string, string> = {};
        if (unit.code) {
          for (const spec of requireSpecs(unit.code)) {
            if (EXTERNALS.has(spec) || spec.startsWith('node:')) continue;
            const target = resolveModuleName(unit.from, spec, pool);
            if (target && modules[target]) deps[spec] = modules[target];
          }
        }
        graph[unit.hash] = deps;
      }
    };

    for (const rec of this.store.list('module').sort((a, b) => a.name.localeCompare(b.name))) {
      const name = `module:${rec.name}`;
      const hash = putCode(name, rec.code, fileLoader(rec.name), rec.name);
      modules[rec.name] = hash;
    }
    resolveGraph();

    const moduleSources: Record<string, string> = {};
    for (const rec of this.store.list('module')) moduleSources[rec.name] = rec.code;
    const appBootstrapHashes: Record<string, Record<string, string>> = {};
    for (const appRec of this.store.list('app')) {
      const bootstraps = appRec.config?.bootstraps;
      if (!bootstraps || typeof bootstraps !== 'object' || Array.isArray(bootstraps)) continue;
      const hashes: Record<string, string> = {};
      for (const [name, entry] of Object.entries(bootstraps)) {
        if (typeof entry !== 'string' || !entry.trim()) continue;
        try {
          const code = compileAppBootstrap(moduleSources, entry.trim());
          hashes[name] = this.putObject({ name: `bootstrap:${appRec.name}:${name}`, code });
        } catch (err: any) {
          throw new PlatformError(
            500,
            `应用 ${appRec.name} 的 bootstrap ${name} 编译失败: ${err?.message || String(err)}`,
          );
        }
      }
      if (Object.keys(hashes).length > 0) appBootstrapHashes[appRec.name] = hashes;
    }

    const scriptRecords = this.store.list('script');

    const apps: Record<string, ManifestApp> = {};
    for (const appRec of this.store.list('app').sort((a, b) => a.name.localeCompare(b.name))) {
      const appKey = appRec.name;
      const appRecords = (type: PlatformRecord['type']) =>
        this.store
          .list(type)
          .filter((rec) => rec.appKey === appKey)
          .sort((a, b) => a.name.localeCompare(b.name));

      const frontends: ManifestFrontend[] = [];
      for (const fe of appRecords('frontend')) {
        const pages: ManifestPage[] = [];
        for (const page of this.store
          .list('page')
          .filter((rec) => rec.appKey === appKey && rec.frontend === fe.name)
          .sort((a, b) => a.name.localeCompare(b.name))) {
          const entry = putCode(
            `page:${appKey}:${fe.name}:${page.name}`,
            page.code,
            'tsx',
            '',
          );
          pages.push({
            id: page.id,
            name: page.name,
            route: String(page.config?.route ?? page.name),
            title: String(page.config?.title ?? ''),
            entry,
          });
        }
        const bootstrap = putCode(
          `frontend-bootstrap:${appKey}:${fe.name}`,
          fe.bootstrap || DEFAULT_FRONTEND_BOOTSTRAP,
          'tsx',
          '',
        );
        frontends.push({ key: fe.name, title: String(fe.config?.title ?? ''), bootstrap, pages });
      }

      const endpoints: ManifestEndpoint[] = [];
      for (const ep of appRecords('endpoint')) {
        const method = String(ep.config?.method ?? 'GET').toUpperCase();
        const endpointPath = String(ep.config?.path ?? '');
        const entry = putCode(`endpoint:${appKey}:${ep.name}`, ep.code, 'ts', '');
        endpoints.push({ id: ep.id, name: ep.name, method, path: endpointPath, entry });
      }

      const crons: ManifestCron[] = [];
      for (const job of appRecords('cron')) {
        const entry = putCode(`cron:${appKey}:${job.name}`, job.code, 'ts', '');
        crons.push({
          id: job.id,
          name: job.name,
          schedule: String(job.config?.schedule ?? ''),
          enabled: job.config?.enabled !== false,
          entry,
        });
      }

      const models = appRecords('model').map((rec) => ({
        id: rec.id,
        name: rec.name,
        config: rec.config ?? {},
      }));

      const scriptCode = (name: string, fallback: string) => {
        const rec = scriptRecords.find((item) => item.appKey === appKey && item.name === name);
        return rec ? rec.code : fallback;
      };
      const flagHash = putCode(`flag:${appKey}`, scriptCode('flag', DEFAULT_FLAG_SCRIPT), 'ts', '');
      const endpointBootstrapHash = putCode(
        `endpoint-bootstrap:${appKey}`,
        scriptCode('endpoint-bootstrap', DEFAULT_ENDPOINT_BOOTSTRAP),
        'ts',
        '',
      );
      const cronBootstrapHash = putCode(
        `cron-bootstrap:${appKey}`,
        scriptCode('cron-bootstrap', DEFAULT_CRON_BOOTSTRAP),
        'ts',
        '',
      );

      apps[appKey] = {
        key: appKey,
        title: String(appRec.config?.title ?? ''),
        dependencies: Array.isArray(appRec.config?.dependencies)
          ? (appRec.config.dependencies as string[])
          : [],
        ...(appBootstrapHashes[appKey] ? { bootstraps: appBootstrapHashes[appKey] } : {}),
        frontends,
        endpoints,
        crons,
        models,
        scripts: {
          flag: flagHash,
          endpointBootstrap: endpointBootstrapHash,
          cronBootstrap: cronBootstrapHash,
        },
      };
    }

    resolveGraph();
    const manifest: Manifest = { kind: 'manifest', version: 1, modules, apps, graph };
    const root = this.putObject(manifest);
    return { root, manifest };
  }

  packageForApp(appKey: string): RuntimePackage {
    const working = this.getWorking();
    const app = working.manifest.apps[appKey];
    if (!app) throw new PlatformError(404, `应用不存在: ${appKey}`);
    return {
      appKey,
      app: { key: app.key, title: app.title, dependencies: app.dependencies },
      workingRoot: working.root,
      snapshots: this.snapshots.map((item) => ({ ...item })),
      scripts: { ...app.scripts },
    };
  }

  listSnapshots(): { snapshots: SnapshotMeta[]; workingRoot: string } {
    const working = this.getWorking();
    return {
      snapshots: this.snapshots.map((item) => ({ ...item })),
      workingRoot: working.root,
    };
  }

  createSnapshot(input: { name?: string; message?: string }): SnapshotMeta {
    const working = this.refreshWorking();
    let name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) {
      name = `snapshot-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`;
    }
    if (this.snapshots.some((item) => item.name === name)) {
      throw new PlatformError(409, `快照名称已存在: ${name}`);
    }
    const meta: SnapshotMeta = {
      id: `snap_${randomBytes(4).toString('hex')}`,
      name,
      ...(typeof input.message === 'string' && input.message.trim() ? { message: input.message.trim() } : {}),
      hash: working.root,
      createdAt: Date.now(),
    };
    this.snapshots.push(meta);
    this.persistSnapshots();
    return { ...meta };
  }

  removeSnapshot(id: string): SnapshotMeta {
    const index = this.snapshots.findIndex((item) => item.id === id);
    if (index < 0) throw new PlatformError(404, '快照不存在');
    const [removed] = this.snapshots.splice(index, 1);
    this.persistSnapshots();
    return { ...removed };
  }

  renameSnapshot(id: string, nameInput: string): SnapshotMeta {
    const name = nameInput.trim();
    if (!name) throw new PlatformError(400, '快照名称不能为空');
    const target = this.snapshots.find((item) => item.id === id);
    if (!target) throw new PlatformError(404, '快照不存在');
    if (this.snapshots.some((item) => item.id !== id && item.name === name)) {
      throw new PlatformError(409, `快照名称已存在: ${name}`);
    }
    target.name = name;
    this.persistSnapshots();
    return { ...target };
  }

  getSnapshotBundle(hash: string): SnapshotBundle {
    const manifest = this.getObject(hash);
    if (!manifest || manifest.kind !== 'manifest') throw new PlatformError(404, `快照不存在: ${hash}`);
    const m = manifest as Manifest;
    const pending = new Set<string>();
    for (const app of Object.values(m.apps)) {
      for (const hashValue of Object.values(app.bootstraps ?? {})) pending.add(hashValue);
      pending.add(app.scripts.flag);
      pending.add(app.scripts.endpointBootstrap);
      pending.add(app.scripts.cronBootstrap);
      for (const fe of app.frontends) {
        pending.add(fe.bootstrap);
        for (const page of fe.pages) pending.add(page.entry);
      }
      for (const ep of app.endpoints) pending.add(ep.entry);
      for (const job of app.crons) pending.add(job.entry);
    }
    for (const hashValue of Object.values(m.modules)) pending.add(hashValue);

    const seen = new Set<string>();
    while (pending.size > 0) {
      const current = pending.values().next().value as string;
      pending.delete(current);
      if (seen.has(current)) continue;
      seen.add(current);
      const deps = m.graph?.[current] ?? {};
      for (const target of Object.values(deps)) {
        if (!seen.has(target)) pending.add(target);
      }
    }

    const objects: Record<string, CodeObject> = {};
    for (const codeHash of seen) {
      const obj = this.getObject(codeHash);
      objects[codeHash] = {
        name: String(obj?.name ?? ''),
        code: String(obj?.code ?? ''),
        ...(obj?.error ? { error: String(obj.error) } : {}),
      };
    }
    return {
      hash,
      manifest: { modules: m.modules ?? {}, apps: m.apps ?? {}, graph: m.graph ?? {} },
      objects,
    };
  }
}
