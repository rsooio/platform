import type { Store } from './store.ts';
import type { Db } from './db.ts';
import type { RecordType } from './types.ts';

const LIB_VALIDATE = `exports.requireText = function requireText(value, field) {
  const text = String(value == null ? '' : value).trim();
  if (!text) {
    throw Object.assign(new Error((field || '内容') + '不能为空'), { status: 400 });
  }
  return text;
};
`;

const LIB_TODOS = `const db = require('db');
const { requireText } = require('./validate');

const todos = db.model('todos');

exports.list = () => todos.list();

exports.create = (input) => {
  todos.create({ text: requireText(input && input.text, '待办内容'), done: false });
  return todos.list();
};

exports.toggle = (id) => {
  const row = todos.get(id);
  if (!row) {
    throw Object.assign(new Error('待办不存在'), { status: 404 });
  }
  todos.update(row.id, { done: !row.done });
  return todos.list();
};

exports.remove = (id) => {
  todos.remove(id);
  return todos.list();
};
`;

const API_HELLO = `exports.greet = async (ctx) => {
  const name = String(ctx.query.name || 'World');
  return {
    message: '你好，' + name + '！',
    time: new Date().toISOString(),
  };
};
`;

const API_TODOS_LIST = `const todos = require('../../lib/todos');

exports.main = async () => ({ items: todos.list() });
`;

const API_TODOS_CREATE = `const todos = require('../../lib/todos');

exports.main = async (ctx) => ({ items: todos.create(ctx.body) });
`;

const API_TODOS_TOGGLE = `const todos = require('../../lib/todos');

exports.main = async (ctx) => ({ items: todos.toggle(ctx.params.id) });
`;

const API_TODOS_REMOVE = `const todos = require('../../lib/todos');

exports.main = async (ctx) => ({ items: todos.remove(ctx.params.id) });
`;

const JOB_HEARTBEAT = `const db = require('db');

exports.main = async (ctx) => {
  const count = db.model('todos').count();
  ctx.log('心跳：当前待办数量', count);
  return { todos: count, at: new Date().toISOString() };
};
`;

const COMPONENT_BADGE = `module.exports = function Badge({ children }) {
  return <span className="badge">{children}</span>;
};
`;

const PAGE_HOME = `const { useState, useEffect } = require('react');
const { Link } = require('react-router-dom');
const { api } = require('runtime');

module.exports = function Home() {
  const [count, setCount] = useState(0);
  const [greeting, setGreeting] = useState('正在加载接口数据…');

  useEffect(() => {
    api('/api/hello', { query: { name: 'Platform' } })
      .then((res) => setGreeting(res.message))
      .catch((err) => setGreeting('接口调用失败：' + err.message));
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
        这个页面、它调用的接口以及待办数据都来自数据中心，可在 <a href="/admin">管理后台</a> 中修改。
      </p>
    </div>
  );
};
`;

const PAGE_TODOS = `const { useState, useEffect } = require('react');
const { Link } = require('react-router-dom');
const { api } = require('runtime');

module.exports = function Todos() {
  const [items, setItems] = useState([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api('/api/todos')
      .then((res) => setItems(res.items))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function add() {
    const value = text.trim();
    if (!value) return;
    try {
      const res = await api('/api/todos', { method: 'POST', body: { text: value } });
      setItems(res.items);
      setText('');
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggle(item) {
    try {
      const res = await api('/api/todos/' + item.id, { method: 'PATCH' });
      setItems(res.items);
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(id) {
    try {
      const res = await api('/api/todos/' + id, { method: 'DELETE' });
      setItems(res.items);
    } catch (err) {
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
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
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
};
`;

const PAGE_ABOUT = `const { useParams, useSearchParams, Link } = require('react-router-dom');
const Badge = require('../components/Badge');

module.exports = function About() {
  const { name } = useParams();
  const [search] = useSearchParams();
  return (
    <div className="page">
      <h1>关于</h1>
      <p>路由参数 name：<Badge>{name}</Badge></p>
      <p>Query 参数 from：{search.get('from') || '（无）'}</p>
      <p>本页面复用了组件 <code>Badge</code>，它的代码同样来自数据中心的组件数据。</p>
      <Link className="btn" to="/">返回首页</Link>
    </div>
  );
};
`;

export function seedStore(store: Store): void {
  const put = (type: RecordType, name: string, config: Record<string, any>, code: string) => {
    if (!store.find(type, name)) store.save({ type, name, config, code });
  };

  put('model', 'todos', {
    fields: [
      { name: 'text', type: 'string', label: '内容', required: true },
      { name: 'done', type: 'boolean', label: '已完成', default: false },
    ],
  }, '');

  // 共享模块
  put('module', 'lib/validate.js', {}, LIB_VALIDATE);
  put('module', 'lib/todos.js', {}, LIB_TODOS);

  // 接口文件
  put('endpoint', 'api/hello.js', { method: 'GET', path: '/api/hello', handler: 'greet' }, API_HELLO);
  put('endpoint', 'api/todos/list.js', { method: 'GET', path: '/api/todos', handler: 'main' }, API_TODOS_LIST);
  put('endpoint', 'api/todos/create.js', { method: 'POST', path: '/api/todos', handler: 'main' }, API_TODOS_CREATE);
  put('endpoint', 'api/todos/toggle.js', { method: 'PATCH', path: '/api/todos/:id', handler: 'main' }, API_TODOS_TOGGLE);
  put('endpoint', 'api/todos/remove.js', { method: 'DELETE', path: '/api/todos/:id', handler: 'main' }, API_TODOS_REMOVE);

  // 定时任务文件
  put('cron', 'jobs/heartbeat.js', { schedule: '*/30 * * * *', handler: 'main', enabled: true }, JOB_HEARTBEAT);

  // 前端组件与页面
  put('component', 'components/Badge.jsx', {}, COMPONENT_BADGE);
  put('page', 'pages/home.jsx', { route: '/', title: '首页' }, PAGE_HOME);
  put('page', 'pages/todos.jsx', { route: '/todos', title: '待办事项' }, PAGE_TODOS);
  put('page', 'pages/about.jsx', { route: '/about/:name', title: '关于' }, PAGE_ABOUT);
}

export function seedDb(db: Db): void {
  if (!db.hasModel('todos') || db.hasTable('todos')) return;
  db.create('todos', { text: '阅读 README，了解数据模型与代码组织', done: true });
  db.create('todos', { text: '在后台编辑首页并刷新预览', done: false });
}
