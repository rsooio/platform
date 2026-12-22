#!/usr/bin/env -S node --experimental-vm-modules --disable-warning=ExperimentalWarning
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NetworkRuntime } from './runtime.ts';

interface ParsedArgs {
  target: string;
  packages: Record<string, string>;
  hostModules: string[];
  env: string[];
}

function usage(): string {
  return `用法: runtime [选项] <文件 | URL | npm:包>

选项:
  --package <名称>=<目标>   将裸模块名映射到 npm 目标，例如 --package hono=npm:hono@5.0.3
  --host <模块名>           从宿主进程加载模块，例如 --host ws
  --env <条件列表>          jspm 环境条件，逗号分隔，默认 node,import,development
`;
}

function parseArgs(argv: string[]): ParsedArgs {
  const packages: Record<string, string> = {};
  const hostModules: string[] = [];
  let env = ['node', 'import', 'development'];
  let target = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--') {
      target = argv.slice(i + 1).join(' ');
      break;
    }
    if (arg === '--package') {
      const value = argv[++i] ?? '';
      const index = value.indexOf('=');
      if (index <= 0 || index === value.length - 1) throw new Error(`--package 参数无效: ${value}`);
      packages[value.slice(0, index)] = value.slice(index + 1);
      continue;
    }
    if (arg === '--host' || arg === '--host-module') {
      const value = argv[++i] ?? '';
      if (!value) throw new Error('--host 需要模块名');
      hostModules.push(value);
      continue;
    }
    if (arg === '--env') {
      const value = argv[++i] ?? '';
      if (!value) throw new Error('--env 需要环境条件');
      env = value.split(',').map((item) => item.trim()).filter(Boolean);
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      console.log(usage());
      process.exit(0);
    }
    if (!target) {
      target = arg;
      continue;
    }
    throw new Error(`多余的参数: ${arg}`);
  }
  if (!target) throw new Error(usage());
  return { target, packages, hostModules, env };
}

async function resolveTarget(target: string): Promise<string> {
  if (
    target.startsWith('npm:') ||
    target.startsWith('file:') ||
    target.startsWith('http://') ||
    target.startsWith('https://')
  ) {
    return target;
  }
  const resolved = path.resolve(process.cwd(), target);
  if (!fs.existsSync(resolved)) throw new Error(`文件不存在: ${resolved}`);
  return pathToFileURL(resolved).href;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const specifier = await resolveTarget(args.target);
  const runtime = new NetworkRuntime({
    env: args.env,
    packages: args.packages,
    hostModules: args.hostModules,
  });
  await runtime.import(specifier);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exitCode = 1;
});
