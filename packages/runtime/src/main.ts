import { existsSync } from 'node:fs';
import path from 'node:path';
import { startRuntime } from './server.ts';

const runtime = await startRuntime();
const base = `http://${runtime.host}:${runtime.port}`;

console.log(`Platform 配置中心已启动`);
console.log(`  管理后台:  ${base}/admin`);
console.log(`  应用列表:  ${base}/admin/apps`);

const clientDist = path.resolve(import.meta.dirname, '../../client/dist');
const adminDist = path.resolve(import.meta.dirname, '../../admin/dist');
if (!existsSync(path.join(clientDist, 'index.html')) || !existsSync(path.join(adminDist, 'index.html'))) {
  console.log('提示：前端尚未构建，请运行 npm run build');
}

const shutdown = () => {
  runtime.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
