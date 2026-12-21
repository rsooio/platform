import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { compilePlatformBundle } from '../seed-src/server/build.ts';

interface PlatformRecord {
  id: string;
  type: string;
  name: string;
  config: Record<string, unknown>;
  code: string;
  createdAt: number;
  updatedAt: number;
}

const root = path.resolve(import.meta.dirname, '../../..');
const seedRoot = path.resolve(root, 'packages/bootstrap/seed-src');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(root, 'data');
const objectsDir = path.join(dataDir, 'objects');
const storeFile = path.join(dataDir, 'store.json');
const pointerFile = path.join(dataDir, 'platform.json');

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function writeObject(name: string, code: string): string {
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

function walk(dir: string, prefix: string, out: Map<string, string>): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const name = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walk(full, name, out);
    } else if (/\.(ts|tsx|js|jsx|css|html|json)$/.test(entry.name)) {
      out.set(name, fs.readFileSync(full, 'utf8'));
    }
  }
}

function loadStore(): { records: PlatformRecord[] } {
  if (!fs.existsSync(storeFile)) return { records: [] };
  try {
    const data = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
    return { records: Array.isArray(data?.records) ? data.records : [] };
  } catch {
    return { records: [] };
  }
}

function recordId(name: string): string {
  return `platform_${sha256(`platform:${name}`).slice(0, 8)}`;
}

const seedFiles = new Map<string, string>();
walk(path.join(seedRoot, 'server'), 'server', seedFiles);
walk(path.join(seedRoot, 'admin'), 'admin', seedFiles);

const store = loadStore();
const existing = store.records.filter((rec) => rec.type === 'platform');
const now = Date.now();
const byName = new Map(existing.map((rec) => [rec.name, rec]));

for (const [name, code] of seedFiles) {
  if (byName.has(name)) continue;
  const rec: PlatformRecord = {
    id: recordId(name),
    type: 'platform',
    name,
    config: {},
    code,
    createdAt: now,
    updatedAt: now,
  };
  store.records.push(rec);
  byName.set(name, rec);
}

fs.mkdirSync(dataDir, { recursive: true });
const tmpStore = `${storeFile}.${process.pid}.tmp`;
fs.writeFileSync(tmpStore, JSON.stringify({ records: store.records }, null, 2));
fs.renameSync(tmpStore, storeFile);

const files: Record<string, string> = {};
for (const [name, rec] of byName) files[name] = rec.code;
const compiled = await compilePlatformBundle(files);
const entries = {
  server: writeObject('platform:server', compiled.server),
  admin: writeObject('platform:admin', compiled.admin),
  adminHtml: writeObject('platform:admin-html', compiled.adminHtml),
};
const manifest = { kind: 'platform-manifest', version: 1, entries };
const rootHash = writeObject('platform:manifest', JSON.stringify(manifest));
const tmpPointer = `${pointerFile}.${process.pid}.tmp`;
fs.writeFileSync(tmpPointer, JSON.stringify({ root: rootHash }, null, 2));
fs.renameSync(tmpPointer, pointerFile);

console.log(`[bootstrap] 平台初始快照已生成: ${rootHash.slice(0, 12)} (${byName.size} 个源码文件)`);
