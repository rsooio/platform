import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildSync } from 'esbuild';

const SERVER_EXTERNALS = ['hono', '@hono/node-server', 'ws', 'node-cron', 'esbuild'];

export function compileAppBootstrap(files: Record<string, string>, entry: string): string {
  if (!Object.prototype.hasOwnProperty.call(files, entry)) {
    throw new Error(`应用 bootstrap 模块不存在: ${entry}`);
  }
  const hash = createHash('sha256')
    .update(entry)
    .update(JSON.stringify(files))
    .digest('hex')
    .slice(0, 16);
  const dir = path.join(os.tmpdir(), `runtime-bootstrap-${hash}`);
  if (!fs.existsSync(path.join(dir, '.complete'))) {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [name, code] of Object.entries(files)) {
      const file = path.join(dir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, code);
    }
    fs.writeFileSync(path.join(dir, '.complete'), '');
  }
  try {
    const result = buildSync({
      entryPoints: [path.join(dir, entry)],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      target: 'node20',
      jsx: 'automatic',
      logLevel: 'silent',
      external: SERVER_EXTERNALS,
    });
    return result.outputFiles[0].text;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
