import { existsSync } from 'node:fs';
import path from 'node:path';
import { startPlatform } from './server.ts';

const platform = await startPlatform();
const base = `http://${platform.host}:${platform.port}`;

console.log('Platform 配置中心已启动');
console.log(`  管理后台:  ${base}/admin`);

const adminDist = path.resolve(import.meta.dirname, '../../admin/dist');
if (!existsSync(path.join(adminDist, 'index.html'))) {
  console.log('提示：管理后台尚未构建，请运行 npm run build');
}

const shutdown = () => {
  platform.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
