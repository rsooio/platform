import type { Store } from './store.ts';
import type { Db } from './db.ts';
import type { RecordType } from './types.ts';

const LIB_VALIDATE = `export function requireText(value: unknown, field?: string): string {
  const text = String(value == null ? '' : value).trim();
  if (!text) {
    throw Object.assign(new Error((field || '内容') + '不能为空'), { status: 400 });
  }
  return text;
}
`;

const LIB_TODOS = `import db from 'db';
import { requireText } from './validate';

const todos = db.model('todos');

export function list() {
  return todos.list();
}

export function create(input: any) {
  todos.create({ text: requireText(input && input.text, '待办内容'), done: false });
  return todos.list();
}

export function toggle(id: string) {
  const row = todos.get(id);
  if (!row) {
    throw Object.assign(new Error('待办不存在'), { status: 404 });
  }
  todos.update(row.id, { done: !row.done });
  return todos.list();
}

export function remove(id: string) {
  todos.remove(id);
  return todos.list();
}
`;

const API_HELLO = `export default async (ctx: EndpointContext) => {
  const name = String(ctx.query.name || 'World');
  return {
    message: '你好，' + name + '！',
    time: new Date().toISOString(),
  };
};
`;

const API_TODOS_LIST = `import { list } from 'lib/todos';

export default async () => ({ items: list() });
`;

const API_TODOS_CREATE = `import { create } from 'lib/todos';

export default async (ctx: EndpointContext) => ({ items: create(ctx.body) });
`;

const API_TODOS_TOGGLE = `import { toggle } from 'lib/todos';

export default async (ctx: EndpointContext) => ({ items: toggle(ctx.params.id) });
`;

const API_TODOS_REMOVE = `import { remove } from 'lib/todos';

export default async (ctx: EndpointContext) => ({ items: remove(ctx.params.id) });
`;

const JOB_HEARTBEAT = `import db from 'db';

export default async (ctx: CronContext) => {
  const count = db.model('todos').count();
  ctx.log('心跳：当前待办数量', count);
  return { todos: count, at: new Date().toISOString() };
};
`;

const SHARED_BADGE = `export default function Badge({ children }: { children?: any }) {
  return <span className="badge">{children}</span>;
}
`;

const PAGE_HOME = `import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from 'runtime';

interface HelloResponse {
  message: string;
  time: string;
}

export default function Home() {
  const [count, setCount] = useState<number>(0);
  const [greeting, setGreeting] = useState<string>('正在加载接口数据…');

  useEffect(() => {
    api<HelloResponse>('/api/hello', { query: { name: 'Platform' } })
      .then((res) => setGreeting(res.message))
      .catch((err: any) => setGreeting('接口调用失败：' + err.message));
  }, []);

  return (
    <div className="page">
      <section className="hero">
        <h1>Hello, Platform</h1>
        <p className="lead">{greeting}</p>
        <div className="actions">
          <button className="btn primary" onClick={() => setCount(count + 1)}>
            点击计数 {count}
          </button>
          <Link className="btn" to="/todos">待办事项</Link>
          <Link className="btn" to="/about/Platform?from=home">关于页面</Link>
        </div>
      </section>
      <p className="muted">
        这个页面、它调用的接口以及待办数据都来自数据中心，可在 <a href="/admin" target="_blank" rel="noreferrer">管理后台</a> 中修改。
      </p>
    </div>
  );
}
`;

const PAGE_TODOS = `import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from 'runtime';

interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

interface TodoResponse {
  items: TodoItem[];
}

export default function Todos() {
  const [items, setItems] = useState<TodoItem[]>([]);
  const [text, setText] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    api<TodoResponse>('/api/todos')
      .then((res) => setItems(res.items))
      .catch((err: any) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function add() {
    const value = text.trim();
    if (!value) return;
    try {
      const res = await api<TodoResponse>('/api/todos', { method: 'POST', body: { text: value } });
      setItems(res.items);
      setText('');
      setError('');
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function toggle(item: TodoItem) {
    try {
      const res = await api<TodoResponse>('/api/todos/' + item.id, { method: 'PATCH' });
      setItems(res.items);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function remove(id: string) {
    try {
      const res = await api<TodoResponse>('/api/todos/' + id, { method: 'DELETE' });
      setItems(res.items);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="page">
      <h1>待办事项</h1>
      <div className="toolbar">
        <input
          className="input"
          placeholder="输入待办，回车添加"
          value={text}
          onChange={(e: any) => setText(e.target.value)}
          onKeyDown={(e: any) => {
            if (e.key === 'Enter') add();
          }}
        />
        <button className="btn primary" onClick={add}>添加</button>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {loading ? (
        <p className="muted">加载中…</p>
      ) : items.length === 0 ? (
        <p className="muted">暂无待办</p>
      ) : (
        <ul className="list">
          {items.map((item) => (
            <li key={item.id} className={item.done ? 'list-item done' : 'list-item'}>
              <label className="check">
                <input type="checkbox" checked={!!item.done} onChange={() => toggle(item)} />
                <span>{item.text}</span>
              </label>
              <button className="btn small danger" onClick={() => remove(item.id)}>删除</button>
            </li>
          ))}
        </ul>
      )}
      <p className="back"><Link className="btn" to="/">返回首页</Link></p>
    </div>
  );
}
`;

const PAGE_ABOUT = `import { useParams, useSearchParams, Link } from 'react-router-dom';
import Badge from 'components/Badge';

export default function About() {
  const { name } = useParams();
  const [search] = useSearchParams();
  return (
    <div className="page">
      <h1>关于</h1>
      <p>路由参数 name：<Badge>{name}</Badge></p>
      <p>Query 参数 from：{search.get('from') || '（无）'}</p>
      <p>本页面复用了共享组件 <code>Badge</code>，它的代码来自共享代码。</p>
      <Link className="btn" to="/">返回首页</Link>
    </div>
  );
}
`;

export function seedStore(store: Store): void {
  const put = (
    type: RecordType,
    name: string,
    config: Record<string, any>,
    code: string,
    appKey?: string,
  ) => {
    if (type === 'page' || type === 'endpoint' || type === 'cron') {
      const exists = store.list(type).some((rec) => rec.appKey === appKey && rec.name === name);
      if (!exists) store.save({ type, name, config, code, appKey });
      return;
    }
    if (!store.find(type, name)) store.save({ type, name, config, code });
  };

  put('app', 'demo', { title: '示例应用' }, '');

  put('model', 'todos', {
    fields: [
      { name: 'text', type: 'string', label: '内容', required: true },
      { name: 'done', type: 'boolean', label: '已完成', default: false },
    ],
  }, '');

  // 共享代码（平台级，跨应用复用）
  put('module', 'lib/validate.ts', {}, LIB_VALIDATE);
  put('module', 'lib/todos.ts', {}, LIB_TODOS);
  put('module', 'components/Badge.tsx', {}, SHARED_BADGE);

  // 接口（归属 demo 应用）
  put('endpoint', 'GET /api/hello', { method: 'GET', path: '/api/hello' }, API_HELLO, 'demo');
  put('endpoint', 'GET /api/todos', { method: 'GET', path: '/api/todos' }, API_TODOS_LIST, 'demo');
  put('endpoint', 'POST /api/todos', { method: 'POST', path: '/api/todos' }, API_TODOS_CREATE, 'demo');
  put('endpoint', 'PATCH /api/todos/:id', { method: 'PATCH', path: '/api/todos/:id' }, API_TODOS_TOGGLE, 'demo');
  put('endpoint', 'DELETE /api/todos/:id', { method: 'DELETE', path: '/api/todos/:id' }, API_TODOS_REMOVE, 'demo');

  // 定时任务（归属 demo 应用，仅配置；由外部运行时调度）
  put('cron', '*/30 * * * *', { schedule: '*/30 * * * *', enabled: true }, JOB_HEARTBEAT, 'demo');

  // 页面（归属 demo 应用）
  put('page', '/', { route: '/', title: '首页' }, PAGE_HOME, 'demo');
  put('page', '/todos', { route: '/todos', title: '待办事项' }, PAGE_TODOS, 'demo');
  put('page', '/about/:name', { route: '/about/:name', title: '关于' }, PAGE_ABOUT, 'demo');
}

/** 旧数据迁移：保证至少有一个应用，并把没有归属的页面/接口/定时任务归到第一个应用 */
export function ensureApps(store: Store): void {
  let apps = store.list('app');
  if (apps.length === 0) {
    store.save({ type: 'app', name: 'demo', config: { title: '示例应用' }, code: '' });
    apps = store.list('app');
  }
  const fallback = apps[0].name;
  for (const rec of store.list()) {
    if ((rec.type === 'page' || rec.type === 'endpoint' || rec.type === 'cron') && !rec.appKey) {
      store.save({
        id: rec.id,
        type: rec.type,
        name: rec.name,
        config: rec.config,
        code: rec.code,
        appKey: fallback,
      });
    }
  }
}

export function seedDb(db: Db): void {
  if (!db.hasModel('todos') || db.hasTable('todos')) return;
  db.create('todos', { text: '阅读 README，了解数据模型与代码组织', done: true });
  db.create('todos', { text: '在后台编辑首页并刷新预览', done: false });
}
