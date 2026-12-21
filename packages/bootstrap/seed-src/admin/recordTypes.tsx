import { Clock, FileCode2, FileText, Route } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type CodeType = 'page' | 'module' | 'endpoint' | 'cron';

export interface FieldDef {
  key: string;
  label: string;
  kind: 'text' | 'select' | 'checkbox';
  options?: string[];
  placeholder?: string;
}

export interface CodeTypeConfig {
  type: CodeType;
  label: string;
  icon: LucideIcon;
  fields: FieldDef[];
  defaultConfig: (suffix: string) => Record<string, any>;
  defaultCode: () => string;
  describe: (rec: { config: Record<string, any> }) => string;
}

const TEMPLATE_PAGE = `import { useState } from 'react';

export default function NewPage() {
  const [count, setCount] = useState<number>(0);
  return (
    <div className="page">
      <h1>新页面</h1>
      <button className="btn primary" onClick={() => setCount(count + 1)}>
        点击计数 {count}
      </button>
    </div>
  );
}
`;

const TEMPLATE_ENDPOINT = `export default async (ctx: EndpointContext) => {
  return { ok: true, path: ctx.path };
};
`;

const TEMPLATE_CRON = `export default async (ctx: CronContext) => {
  ctx.log('运行', new Date().toISOString());
  return { ok: true };
};
`;

const TEMPLATE_MODULE = `export async function main(ctx: EndpointContext) {
  return { ok: true };
}
`;

export const CODE_TYPE_CONFIG: Record<CodeType, CodeTypeConfig> = {
  page: {
    type: 'page',
    label: '页面',
    icon: FileText,
    fields: [
      { key: 'route', label: '路由', kind: 'text', placeholder: '/about/:name' },
      { key: 'title', label: '标题', kind: 'text', placeholder: '浏览器标题' },
    ],
    defaultConfig: (suffix) => ({ route: `/${suffix}`, title: '新页面' }),
    defaultCode: () => TEMPLATE_PAGE,
    describe: (rec) => String(rec.config.route ?? ''),
  },
  endpoint: {
    type: 'endpoint',
    label: '接口',
    icon: Route,
    fields: [
      { key: 'method', label: '方法', kind: 'select', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      { key: 'path', label: '路径', kind: 'text', placeholder: '/api/hello' },
    ],
    defaultConfig: (suffix) => ({ method: 'GET', path: `/api/${suffix}` }),
    defaultCode: () => TEMPLATE_ENDPOINT,
    describe: (rec) => `${rec.config.method ?? ''} ${rec.config.path ?? ''}`,
  },
  cron: {
    type: 'cron',
    label: '定时任务',
    icon: Clock,
    fields: [
      { key: 'schedule', label: 'Cron 表达式', kind: 'text', placeholder: '*/30 * * * *' },
      { key: 'enabled', label: '启用', kind: 'checkbox' },
    ],
    defaultConfig: () => ({ schedule: '*/5 * * * *', enabled: true }),
    defaultCode: () => TEMPLATE_CRON,
    describe: (rec) => `${rec.config.schedule ?? ''}${rec.config.enabled === false ? '（已停用）' : ''}`,
  },
  module: {
    type: 'module',
    label: '模块',
    icon: FileCode2,
    fields: [],
    defaultConfig: () => ({}),
    defaultCode: () => TEMPLATE_MODULE,
    describe: () => '',
  },
};

export function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 6);
}
