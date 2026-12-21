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

interface HelloResponse {
  message: string;
  time: string;
}

export default function Home() {
  const [count, setCount] = useState<number>(0);
  const [greeting, setGreeting] = useState<string>('正在加载接口数据…');

  useEffect(() => {
    fetch('http://demo/api/hello?name=Platform')
      .then((res) => res.json())
      .then((data: HelloResponse) => setGreeting(data.message))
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

interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

interface TodoResponse {
  items: TodoItem[];
}

async function request(url: string, init?: any): Promise<TodoResponse> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data as TodoResponse;
}

export default function Todos() {
  const [items, setItems] = useState<TodoItem[]>([]);
  const [text, setText] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    request('http://demo/api/todos')
      .then((data) => setItems(data.items))
      .catch((err: any) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function add() {
    const value = text.trim();
    if (!value) return;
    try {
      const data = await request('http://demo/api/todos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value }),
      });
      setItems(data.items);
      setText('');
      setError('');
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function toggle(item: TodoItem) {
    try {
      const data = await request('http://demo/api/todos/' + item.id, { method: 'PATCH' });
      setItems(data.items);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function remove(id: string) {
    try {
      const data = await request('http://demo/api/todos/' + id, { method: 'DELETE' });
      setItems(data.items);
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
    frontend?: string,
  ) => {
    if (type === 'frontend' || type === 'page' || type === 'endpoint' || type === 'cron' || type === 'model') {
      const exists = store
        .list(type)
        .some(
          (rec) =>
            rec.appKey === appKey &&
            (type !== 'page' || rec.frontend === frontend) &&
            rec.name === name,
        );
      if (!exists) {
        store.save({
          type,
          name,
          config,
          code,
          ...(appKey ? { appKey } : {}),
          ...(frontend ? { frontend } : {}),
        });
      }
      return;
    }
    if (!store.find(type, name)) store.save({ type, name, config, code });
  };

  // 统一应用：接口、定时任务、数据库、前端应用都在一个应用里
  put('app', 'demo', { title: '示例应用', dependencies: [] }, '');
  put('frontend', 'web', { title: '示例前端' }, '', 'demo');

  put('model', 'todos', {
    fields: [
      { name: 'text', type: 'string', label: '内容', required: true },
      { name: 'done', type: 'boolean', label: '已完成', default: false },
    ],
  }, '', 'demo');

  // 共享代码（平台级，跨应用复用）
  put('module', 'lib/validate.ts', {}, LIB_VALIDATE);
  put('module', 'lib/todos.ts', {}, LIB_TODOS);
  put('module', 'components/Badge.tsx', {}, SHARED_BADGE);

  // 接口（属于 demo 应用）
  put('endpoint', 'GET /api/hello', { method: 'GET', path: '/api/hello' }, API_HELLO, 'demo');
  put('endpoint', 'GET /api/todos', { method: 'GET', path: '/api/todos' }, API_TODOS_LIST, 'demo');
  put('endpoint', 'POST /api/todos', { method: 'POST', path: '/api/todos' }, API_TODOS_CREATE, 'demo');
  put('endpoint', 'PATCH /api/todos/:id', { method: 'PATCH', path: '/api/todos/:id' }, API_TODOS_TOGGLE, 'demo');
  put('endpoint', 'DELETE /api/todos/:id', { method: 'DELETE', path: '/api/todos/:id' }, API_TODOS_REMOVE, 'demo');

  // 定时任务（属于 demo 应用，仅配置；由外部运行时调度）
  put('cron', '*/30 * * * *', { schedule: '*/30 * * * *', enabled: true }, JOB_HEARTBEAT, 'demo');

  // 页面（属于 demo 应用的前端应用 web）
  put('page', '/', { route: '/', title: '首页' }, PAGE_HOME, 'demo', 'web');
  put('page', '/todos', { route: '/todos', title: '待办事项' }, PAGE_TODOS, 'demo', 'web');
  put('page', '/about/:name', { route: '/about/:name', title: '关于' }, PAGE_ABOUT, 'demo', 'web');
}

/**
 * 旧数据迁移：
 * - 旧版区分前后端应用：把 kind=frontend 的应用转为其后端依赖应用下的 frontend 记录（页面随之迁移），
 *   后端应用转成统一应用；旧的混合应用（无 kind）直接转为统一应用并为其页面创建前端应用
 * - 没有归属的记录归入第一个应用；页面补齐 frontend
 */
export function ensureApps(store: Store): void {
  // 1. 旧版前端应用 -> frontend 记录挂到依赖应用下
  for (const app of store.list('app')) {
    if (app.config?.kind !== 'frontend') continue;
    const deps: string[] = Array.isArray(app.config?.dependencies) ? app.config.dependencies : [];
    const pages = store.list('page').filter((page) => page.appKey === app.name);
    const targetKey = deps.find((dep) => {
      const target = store.find('app', dep);
      return !!target && target.config?.kind !== 'frontend';
    });
    if (targetKey) {
      if (!store.list('frontend').some((fe) => fe.appKey === targetKey && fe.name === app.name)) {
        store.save({
          type: 'frontend',
          appKey: targetKey,
          name: app.name,
          config: { title: String(app.config?.title || app.name) },
          code: '',
        });
      }
      for (const page of pages) {
        store.save({
          id: page.id,
          type: 'page',
          name: page.name,
          config: page.config,
          code: page.code,
          appKey: targetKey,
          frontend: app.name,
        });
      }
      for (const other of store.list('app')) {
        if (other.id === app.id || other.config?.kind === 'frontend') continue;
        const otherDeps: string[] = Array.isArray(other.config?.dependencies) ? other.config.dependencies : [];
        if (otherDeps.includes(app.name)) {
          store.save({
            id: other.id,
            type: 'app',
            name: other.name,
            config: {
              title: other.config?.title || '',
              dependencies: otherDeps.filter((dep) => dep !== app.name && dep !== other.name),
            },
            code: '',
          });
        }
      }
      store.forceRemove(app.id);
    } else {
      store.save({
        id: app.id,
        type: 'app',
        name: app.name,
        config: { title: app.config?.title || '', dependencies: [] },
        code: '',
      });
    }
  }

  // 2. 去掉旧版 kind，规范化依赖
  for (const app of store.list('app')) {
    const cfg = app.config || {};
    const rawDeps: string[] = Array.isArray(cfg.dependencies) ? cfg.dependencies : [];
    const deps: string[] = [];
    for (const rawDep of rawDeps) {
      const dep = String(rawDep || '');
      if (!dep || dep === app.name || deps.includes(dep)) continue;
      if (!store.find('app', dep)) continue;
      deps.push(dep);
    }
    if (cfg.kind !== undefined || !Array.isArray(cfg.dependencies) || deps.length !== rawDeps.length) {
      try {
        store.save({
          id: app.id,
          type: 'app',
          name: app.name,
          config: { title: cfg.title || '', dependencies: deps },
          code: '',
        });
      } catch {
        store.save({
          id: app.id,
          type: 'app',
          name: app.name,
          config: { title: cfg.title || '', dependencies: [] },
          code: '',
        });
      }
    }
  }

  // 3. 有页面但没有 frontend 归属的，归入该应用的前端应用（没有则创建 web）
  for (const app of store.list('app')) {
    const orphanPages = store.list('page').filter((page) => page.appKey === app.name && !page.frontend);
    if (orphanPages.length === 0) continue;
    const existing = store.list('frontend').filter((fe) => fe.appKey === app.name);
    let frontendKey: string;
    if (existing.length > 0) {
      frontendKey = existing[0].name;
    } else {
      let key = 'web';
      let n = 1;
      while (store.list('frontend').some((fe) => fe.appKey === app.name && fe.name === key)) {
        n += 1;
        key = `web-${n}`;
      }
      store.save({ type: 'frontend', appKey: app.name, name: key, config: { title: '前端应用' }, code: '' });
      frontendKey = key;
    }
    for (const page of orphanPages) {
      store.save({
        id: page.id,
        type: 'page',
        name: page.name,
        config: page.config,
        code: page.code,
        appKey: app.name,
        frontend: frontendKey,
      });
    }
  }

  // 4. 没有 appKey 的遗留记录归入第一个应用
  let apps = store.list('app');
  const hasOrphans = store
    .list()
    .some(
      (rec) =>
        (['page', 'frontend', 'endpoint', 'cron', 'model'].includes(rec.type) && !rec.appKey),
    );
  if (apps.length === 0 && (hasOrphans || store.list('app').length === 0)) {
    if (store.list().some((rec) => ['page', 'endpoint', 'cron', 'model', 'frontend'].includes(rec.type))) {
      store.save({ type: 'app', name: 'demo', config: { title: '示例应用', dependencies: [] }, code: '' });
      apps = store.list('app');
    }
  }
  const fallback = apps[0]?.name;
  if (fallback) {
    for (const rec of store.list()) {
      if ((rec.type === 'endpoint' || rec.type === 'cron' || rec.type === 'model') && !rec.appKey) {
        store.save({ id: rec.id, type: rec.type, name: rec.name, config: rec.config, code: rec.code, appKey: fallback });
      }
    }
    const orphanPages = store.list('page').filter((page) => !page.appKey);
    if (orphanPages.length > 0) {
      let fe = store.list('frontend').find((item) => item.appKey === fallback);
      if (!fe) {
        let key = 'web';
        let n = 1;
        while (store.list('frontend').some((item) => item.appKey === fallback && item.name === key)) {
          n += 1;
          key = `web-${n}`;
        }
        store.save({ type: 'frontend', appKey: fallback, name: key, config: { title: '前端应用' }, code: '' });
        fe = store.find('frontend', key);
      }
      if (fe) {
        for (const page of orphanPages) {
          store.save({
            id: page.id,
            type: 'page',
            name: page.name,
            config: page.config,
            code: page.code,
            appKey: fallback,
            frontend: fe.name,
          });
        }
      }
    }
  }
}

export function seedDb(db: Db): void {
  if (!db.hasModel('demo', 'todos') || db.hasTable('demo', 'todos')) return;
  db.create('demo', 'todos', { text: '阅读 README，了解数据模型与代码组织', done: true });
  db.create('demo', 'todos', { text: '在后台编辑首页并刷新预览', done: false });
}
