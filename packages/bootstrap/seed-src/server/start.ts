import path from 'node:path';
import { startPlatform } from './server.ts';

const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(process.cwd(), 'data');
const platform = await startPlatform({ dataDir });
const base = `http://${platform.host}:${platform.port}`;
console.log('Platform 配置中心已启动（由 runtime 加载 bootstrap 文件）');
console.log(`  管理后台:  ${base}/admin`);

const shutdown = () => {
  platform.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
