import path from 'node:path';
import { build } from 'esbuild';
import type { Plugin } from 'esbuild';

export interface CompiledPlatform {
  server: string;
  admin: string;
  adminHtml: string;
}

const SERVER_EXTERNALS = ['hono', '@hono/node-server', 'ws', 'node-cron', 'esbuild'];
const ADMIN_EXTERNALS = [
  'react',
  'react-dom',
  'react-dom/client',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-router',
  'react-router-dom',
  'lucide-react',
];

const ADMIN_IMPORT_MAP = {
  imports: {
    react: 'https://esm.sh/react@18.3.1',
    'react/jsx-runtime': 'https://esm.sh/react@18.3.1/jsx-runtime',
    'react/jsx-dev-runtime': 'https://esm.sh/react@18.3.1/jsx-dev-runtime',
    'react-dom': 'https://esm.sh/react-dom@18.3.1?external=react',
    'react-dom/client': 'https://esm.sh/react-dom@18.3.1/client?external=react',
    'react-router': 'https://esm.sh/react-router@6.30.6?external=react',
    'react-router-dom': 'https://esm.sh/react-router-dom@6.30.6?external=react,react-dom',
    'lucide-react': 'https://esm.sh/lucide-react@1.94.0?external=react',
  },
};

function adminHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Platform 管理后台</title>
    <script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
    <style>
      html, body, #root { height: 100%; }
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
        -webkit-font-smoothing: antialiased;
      }
    </style>
    <script type="importmap">${JSON.stringify(ADMIN_IMPORT_MAP)}</script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/admin/app.js"></script>
  </body>
</html>
`;
}

function resolveVirtualFile(files: Record<string, string>, from: string, specifier: string): string | null {
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  const base = path.posix.normalize(path.posix.join(dir, specifier)).replace(/^\.\//, '');
  if (base.startsWith('../')) return null;
  const hasExt = /\.(jsx?|tsx?|json|css)$/.test(base);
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
    if (Object.prototype.hasOwnProperty.call(files, candidate)) return candidate;
  }
  return null;
}

function virtualPlugin(files: Record<string, string>, root: string): Plugin {
  return {
    name: 'platform-virtual',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') {
          const entry = path.posix.normalize(args.path).replace(/^\.\//, '');
          return { path: entry, namespace: 'platform' };
        }
        if (!args.path.startsWith('./') && !args.path.startsWith('../')) return undefined;
        const resolved = resolveVirtualFile(files, args.importer, args.path);
        if (!resolved) {
          return {
            errors: [{ text: `无法解析平台模块 "${args.path}"（来自 ${args.importer}）` }],
          };
        }
        return { path: resolved, namespace: 'platform' };
      });
      pluginBuild.onLoad({ filter: /.*/, namespace: 'platform' }, (args) => {
        const code = files[args.path];
        if (code === undefined) {
          return { errors: [{ text: `平台源码不存在: ${args.path}` }] };
        }
        let loader: 'ts' | 'tsx' | 'js' | 'jsx' | 'json' | 'css' = 'js';
        if (args.path.endsWith('.tsx')) loader = 'tsx';
        else if (args.path.endsWith('.ts')) loader = 'ts';
        else if (args.path.endsWith('.jsx')) loader = 'jsx';
        else if (args.path.endsWith('.json')) loader = 'json';
        else if (args.path.endsWith('.css')) loader = 'css';
        return { contents: code, loader, resolveDir: root };
      });
    },
  };
}

export async function compilePlatformBundle(files: Record<string, string>): Promise<CompiledPlatform> {
  const root = '/';
  const serverResult = await build({
    entryPoints: ['server/entry.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    jsx: 'automatic',
    logLevel: 'silent',
    external: SERVER_EXTERNALS,
    plugins: [virtualPlugin(files, root)],
  });
  const adminResult = await build({
    entryPoints: ['admin/main.tsx'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    jsx: 'automatic',
    logLevel: 'silent',
    external: ADMIN_EXTERNALS,
    plugins: [virtualPlugin(files, root)],
  });
  return {
    server: serverResult.outputFiles[0].text,
    admin: adminResult.outputFiles[0].text,
    adminHtml: adminHtml(),
  };
}
