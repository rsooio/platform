import { Boxes, Clock, FileCode2, FileText, Route } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type CodeType = 'page' | 'component' | 'module' | 'endpoint' | 'cron';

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
  backend: boolean;
  defaultPath: (suffix: string) => string;
  defaultConfig: (suffix: string) => Record<string, any>;
  defaultCode: () => string;
  describe: (rec: { config: Record<string, any> }) => string;
}

const TEMPLATE_PAGE = `const { useState } = require('react');

module.exports = function NewPage() {
  const [count, setCount] = useState(0);
  return (
    <div className="page">
      <h1>新页面</h1>
      <button className="btn primary" onClick={() => setCount(count + 1)}>
        点击计数 {count}
      </button>
    </div>
  );
};
`;

const TEMPLATE_COMPONENT = `module.exports = function NewComponent({ children }) {
  return <div className="card">{children}</div>;
};
`;

const TEMPLATE_BACKEND = `exports.main = async (ctx) => {
  return { ok: true };
};
`;

const TEMPLATE_CRON = `exports.main = async (ctx) => {
  ctx.log('运行', new Date().toISOString());
  return { ok: true };
};
`;

export const CODE_TYPE_LIST: CodeType[] = ['page', 'component', 'endpoint', 'cron', 'module'];
export const RECORD_TYPE_LIST: CodeType[] = ['page', 'component', 'endpoint', 'cron'];

export const CODE_TYPE_CONFIG: Record<CodeType, CodeTypeConfig> = {
  page: {
    type: 'page',
    label: '页面',
    icon: FileText,
    fields: [
      { key: 'route', label: '路由', kind: 'text', placeholder: '/about/:name' },
      { key: 'title', label: '标题', kind: 'text', placeholder: '浏览器标题' },
    ],
    backend: false,
    defaultPath: (suffix) => `pages/${suffix}.jsx`,
    defaultConfig: (suffix) => ({ route: `/${suffix}`, title: '新页面' }),
    defaultCode: () => TEMPLATE_PAGE,
    describe: (rec) => String(rec.config.route ?? ''),
  },
  component: {
    type: 'component',
    label: '组件',
    icon: Boxes,
    fields: [],
    backend: false,
    defaultPath: (suffix) => `components/${suffix}.jsx`,
    defaultConfig: () => ({}),
    defaultCode: () => TEMPLATE_COMPONENT,
    describe: () => '',
  },
  endpoint: {
    type: 'endpoint',
    label: '接口',
    icon: Route,
    fields: [
      { key: 'method', label: '方法', kind: 'select', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      { key: 'path', label: '路径', kind: 'text', placeholder: '/api/hello' },
      { key: 'handler', label: '函数', kind: 'text', placeholder: 'main' },
    ],
    backend: true,
    defaultPath: (suffix) => `api/${suffix}.js`,
    defaultConfig: (suffix) => ({ method: 'GET', path: `/api/${suffix}`, handler: 'main' }),
    defaultCode: () => TEMPLATE_BACKEND,
    describe: (rec) => `${rec.config.method ?? ''} ${rec.config.path ?? ''}`,
  },
  cron: {
    type: 'cron',
    label: '定时任务',
    icon: Clock,
    fields: [
      { key: 'schedule', label: 'Cron 表达式', kind: 'text', placeholder: '*/30 * * * *' },
      { key: 'handler', label: '函数', kind: 'text', placeholder: 'main' },
      { key: 'enabled', label: '启用', kind: 'checkbox' },
    ],
    backend: true,
    defaultPath: (suffix) => `jobs/${suffix}.js`,
    defaultConfig: () => ({ schedule: '*/5 * * * *', handler: 'main', enabled: true }),
    defaultCode: () => TEMPLATE_CRON,
    describe: (rec) => `${rec.config.schedule ?? ''}${rec.config.enabled === false ? '（已停用）' : ''}`,
  },
  module: {
    type: 'module',
    label: '模块',
    icon: FileCode2,
    fields: [],
    backend: true,
    defaultPath: (suffix) => `lib/${suffix}.js`,
    defaultConfig: () => ({}),
    defaultCode: () => TEMPLATE_BACKEND,
    describe: () => '',
  },
};

export function isCodeType(type: string): type is CodeType {
  return (CODE_TYPE_LIST as string[]).includes(type);
}

export function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 6);
}
