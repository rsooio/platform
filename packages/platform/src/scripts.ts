import type { Store } from './store.ts';

export interface ScriptDef {
  name: 'flag' | 'frontend-bootstrap' | 'server-bootstrap';
  title: string;
  code: string;
}

export const DEFAULT_SCRIPTS: ScriptDef[] = [
  {
    name: 'flag',
    title: 'flag 分发',
    code: `// flag 分发：根据求值上下文选择快照，返回快照名称 / 哈希 / id；返回 'latest' 使用最新配置
export default async (ctx: FlagContext) => {
  // ctx.user / ctx.tenant / ctx.headers 由调用方传入
  return 'latest';
};
`,
  },
  {
    name: 'frontend-bootstrap',
    title: '前端 bootstrap',
    code: `// 前端 bootstrap：ctx.start() 启动默认路由，可用 ctx.loadPage / ctx.mount 自定义
export default async (ctx: FrontendBootstrapContext) => {
  return ctx.start();
};
`,
  },
  {
    name: 'server-bootstrap',
    title: '服务端 bootstrap',
    code: `// 服务端 bootstrap：next() 执行接口或定时任务入口，可在此包裹、记录或改写
export default async (ctx: ServerBootstrapContext, next: () => Promise<any>) => {
  return next();
};
`,
  },
];

export function ensureAppScripts(store: Store): void {
  for (const app of store.list('app')) {
    for (const def of DEFAULT_SCRIPTS) {
      const exists = store
        .list('script')
        .some((rec) => rec.appKey === app.name && rec.name === def.name);
      if (!exists) {
        store.save({ type: 'script', name: def.name, config: {}, code: def.code, appKey: app.name });
      }
    }
  }
}
