import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { compilePlatformBundle } from './build.ts';
import type { CompiledPlatform } from './build.ts';
import { PlatformError, errorMessage } from './types.ts';
import type { PlatformRecord } from './types.ts';
import type { Store } from './store.ts';

export interface PlatformSnapshot {
  kind: 'platform-manifest';
  version: 1;
  entries: { server: string; admin: string; adminHtml: string };
}

const ALLOWED_NAME = /^(server|admin)\/[A-Za-z0-9_./-]+\.(ts|tsx|js|jsx|css|html|json)$/;

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function writeObject(objectsDir: string, name: string, code: string): string {
  const json = JSON.stringify({ name, code });
  const hash = sha256(json);
  const file = path.join(objectsDir, `${hash}.json`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(objectsDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, json);
    fs.renameSync(tmp, file);
  }
  return hash;
}

function readObject(objectsDir: string, hash: string): { name: string; code: string } {
  const file = path.join(objectsDir, `${hash}.json`);
  if (!fs.existsSync(file)) throw new PlatformError(404, `对象不存在: ${hash}`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new PlatformError(500, `对象损坏: ${hash}`);
  }
}

export class SelfCodeService {
  private store: Store;
  private dataDir: string;
  private objectsDir: string;
  private pointerFile: string;
  private manifest: PlatformSnapshot | null = null;

  constructor(store: Store, dataDir: string) {
    this.store = store;
    this.dataDir = dataDir;
    this.objectsDir = path.join(dataDir, 'objects');
    this.pointerFile = path.join(dataDir, 'platform.json');
    this.loadManifest();
  }

  private loadManifest(): void {
    if (!fs.existsSync(this.pointerFile)) {
      throw new PlatformError(500, '平台自身快照不存在，请先运行 npm run build');
    }
    const pointer = JSON.parse(fs.readFileSync(this.pointerFile, 'utf8'));
    const manifestObject = readObject(this.objectsDir, String(pointer.root ?? ''));
    const manifest = JSON.parse(manifestObject.code) as PlatformSnapshot;
    if (!manifest || manifest.kind !== 'platform-manifest' || !manifest.entries) {
      throw new PlatformError(500, '平台自身快照清单损坏');
    }
    this.manifest = manifest;
  }

  private snapshotInfo(): { root: string; entries: PlatformSnapshot['entries'] } {
    if (!this.manifest) throw new PlatformError(500, '平台自身快照未加载');
    const pointer = JSON.parse(fs.readFileSync(this.pointerFile, 'utf8'));
    return { root: String(pointer.root ?? ''), entries: { ...this.manifest.entries } };
  }

  files(): PlatformRecord[] {
    return this.store.list('platform').sort((a, b) => a.name.localeCompare(b.name));
  }

  snapshot(): { root: string; entries: PlatformSnapshot['entries'] } {
    return this.snapshotInfo();
  }

  adminHtml(): string {
    if (!this.manifest) throw new PlatformError(500, '平台自身快照未加载');
    return readObject(this.objectsDir, this.manifest.entries.adminHtml).code;
  }

  adminCode(): string {
    if (!this.manifest) throw new PlatformError(500, '平台自身快照未加载');
    return readObject(this.objectsDir, this.manifest.entries.admin).code;
  }

  private async compile(files: Record<string, string>): Promise<CompiledPlatform> {
    try {
      return await compilePlatformBundle(files);
    } catch (err: any) {
      const details = Array.isArray(err?.errors)
        ? err.errors.map((item: any) => item.text).join('；')
        : errorMessage(err);
      throw new PlatformError(400, `平台代码编译失败: ${details}`);
    }
  }

  private writeSnapshot(compiled: CompiledPlatform): { root: string; entries: PlatformSnapshot['entries'] } {
    const entries = {
      server: writeObject(this.objectsDir, 'platform:server', compiled.server),
      admin: writeObject(this.objectsDir, 'platform:admin', compiled.admin),
      adminHtml: writeObject(this.objectsDir, 'platform:admin-html', compiled.adminHtml),
    };
    const manifest: PlatformSnapshot = { kind: 'platform-manifest', version: 1, entries };
    const root = writeObject(this.objectsDir, 'platform:manifest', JSON.stringify(manifest));
    const tmp = `${this.pointerFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ root }, null, 2));
    fs.renameSync(tmp, this.pointerFile);
    this.manifest = manifest;
    return { root, entries };
  }

  private fileMap(overrides: Record<string, string> = {}): Record<string, string> {
    const map: Record<string, string> = {};
    for (const rec of this.files()) map[rec.name] = rec.code;
    Object.assign(map, overrides);
    return map;
  }

  async save(name: string, code: string): Promise<{ record: PlatformRecord; snapshot: { root: string; entries: PlatformSnapshot['entries'] } }> {
    if (!ALLOWED_NAME.test(name) || name.includes('..')) {
      throw new PlatformError(400, `平台文件路径不合法: ${name}`);
    }
    const compiled = await this.compile(this.fileMap({ [name]: code }));
    const existing = this.store.list('platform').find((rec) => rec.name === name);
    const record = this.store.save({
      ...(existing ? { id: existing.id } : {}),
      type: 'platform',
      name,
      config: {},
      code,
    });
    const snapshot = this.writeSnapshot(compiled);
    return { record, snapshot };
  }

  async rebuild(): Promise<{ snapshot: { root: string; entries: PlatformSnapshot['entries'] } }> {
    const compiled = await this.compile(this.fileMap());
    return { snapshot: this.writeSnapshot(compiled) };
  }
}
