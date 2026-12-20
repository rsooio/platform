# Platform

基于数据中心的 Web 可视化开发平台。页面、共享代码（模块）、接口、定时任务、数据模型都是数据中心里的记录；客户端启动时先加载数据，再组装成 React 应用并渲染。仓库里不包含任何写死的业务页面。

## 快速开始

要求 Node.js ≥ 24（直接运行 TypeScript）与 npm。

```bash
npm install
npm run build   # 构建客户端与管理后台
npm start       # 启动运行时
```

- 应用：http://127.0.0.1:3000/
- 管理后台：http://127.0.0.1:3000/admin

环境变量：`PORT`（默认 `3000`）、`HOST`（默认 `127.0.0.1`）、`DATA_DIR`（默认 `./data`）。
首次启动自动写入种子数据。数据保存在 `data/store.json` 与 `data/db.json`。

## 目录结构

```
packages/
  runtime/   服务端运行时（TypeScript，由 Node 直接运行）
    src/store.ts     数据中心：记录 CRUD、校验、持久化（页面/接口/定时任务的 name 自动派生）
    src/db.ts        数据库：模型数据行 CRUD、类型校验、持久化
    src/modules.ts   后端模块系统（共享代码文件池 + 记录代码内联执行）
    src/cron.ts      定时调度（node-cron）与任务状态
    src/compile.ts   esbuild 将前端 JSX 编译为 CJS
    src/server.ts    Hono：平台 API、用户接口分发、静态托管
    src/seed.ts      种子数据
    src/main.ts      启动入口
  client/   客户端运行时（Vite + React 18 + react-router-dom）
    src/main.tsx     启动：拉取 bootstrap 数据 -> 组装 -> 渲染
    src/loader.ts    浏览器端 CJS 加载器（共享代码文件池 + 页面入口）
    src/app.tsx      按页面数据生成路由表，交给 React Router 渲染
    src/runtime.ts   提供给用户代码的 api 封装
  admin/    管理后台（Vite + React + Tailwind CSS + Monaco + lucide-react）
```

## 运行机制

- **运行时**：维护数据中心与数据库；把共享代码（`module`）当虚拟文件系统加载；把 HTTP 请求分发给接口记录的代码；按 cron 表达式调度定时任务的代码；用 esbuild 编译页面和前端共享代码，通过 `/__platform/bootstrap` 下发给客户端；托管客户端和管理后台。
- **客户端**：页面打开时先 `GET /__platform/bootstrap`，拿到页面列表与共享代码文件（已编译成 CJS）。`createLoader` 把共享代码注册为可按路径 `require` 的模块，页面以 `page:<id>` 作为入口；`app.tsx` 用页面配置生成 React Router 路由表，然后交给 React 渲染。未匹配的路径显示 404。
- **管理后台**：顶栏导航（页面、接口、定时任务、代码、数据库），浅色界面。页面、接口、定时任务都有各自的代码编辑器，元数据通过弹窗创建和修改；「代码」编辑器仅用于共享代码（`module` 文件）；「数据库」管理模型定义与数据。

## 数据模型

所有记录结构统一为 `{ id, type, name, config, code, createdAt, updatedAt }`。

| type | name | config | code |
| --- | --- | --- | --- |
| `page` | 自动派生为 `route` | `{ route, title }` | React 页面组件（JSX） |
| `module` | 共享代码文件路径（如 `lib/todos.js`、`components/Badge.jsx`） | `{}` | CommonJS；前端共享代码可写 JSX |
| `endpoint` | 自动派生为 `METHOD path` | `{ method, path }` | CommonJS，导出一个处理函数 |
| `cron` | 自动派生为 `schedule` | `{ schedule, enabled }` | CommonJS，导出一个处理函数 |
| `model` | 模型名（如 `todos`） | `{ fields: [{ name, type, label?, required?, default? }] }` | — |

- **共享代码文件空间**：只有 `module` 记录是文件，`name` 是文件路径（全局唯一）。路径以 `.js` 或 `.jsx` 结尾，每段只含字母、数字、`_`、`.`、`-`，不能有 `.`/`..` 段；`db.js` 与 `db/index.js` 为保留名（对应虚拟模块 `db`）。
- **页面、接口、定时任务不是文件**，没有文件路径，也不出现在文件空间里；它们的 `name` 在保存时由 `config` 自动派生（分别等于 `route`、`METHOD path`、`schedule`），仅用于展示和日志。
- 页面 `config.route` 唯一，不能使用 `/admin`、`/__*`、`/assets` 等保留路径。
- 接口 `method + path` 唯一；`path` 支持 `:param`（如 `/api/todos/:id`）。没有 `handler` 字段，处理函数固定为代码的默认导出。
- 定时任务 `schedule` 使用 node-cron 语法（5 段，或 6 段且第一段为秒）；允许多个任务使用相同的表达式；`enabled: false` 时停止调度。没有 `handler` 字段。
- 模型名只能包含字母、数字、下划线且不以数字开头；字段类型 `string / text / number / boolean / date / json`，`id / createdAt / updatedAt` 为保留字段。模型数据行单独保存在 `data/db.json`，行结构为 `{ id, ...字段, createdAt, updatedAt }`。

### 运行环境的模块池

- **前端**（浏览器 loader）：共享代码 `module` 文件 + 页面代码（以 `page:<id>` 为入口）。页面与共享代码都可以 `require` 共享代码；页面没有文件路径，`require` 从共享文件空间根路径开始解析（如 `require('components/Badge')`）；共享代码文件之间可以相对自身路径 `require`（如 `lib/todos.js` 里 `require('./validate')`）。省略扩展名时依次尝试 `.jsx`、`.js`、`/index.jsx`、`/index.js`。
- **后端**（Node loader）：共享代码 `module` 文件池 + 接口/定时任务记录的内联代码。接口/定时任务代码 `require` 共享代码时从根路径解析（如 `require('lib/todos')`，`./lib/todos` 同样从根解析）；共享代码文件之间可以相对路径 `require`。不能加载 Node 内置模块或 npm 包；额外提供虚拟模块 `db`。
- 约定前端共享代码用 `.jsx`（React 组件、hooks、工具），后端共享代码用 `.js`（CJS）；同一份 `module` 文件经 esbuild 编译后随 bootstrap 下发，也原样进入后端模块池，由用户按目录和扩展名分离前后端用途。

## 客户端代码（页面与共享代码）

页面（`page`）和共享代码（`module`）都是 JSX + CJS。服务端用 esbuild 转成 CJS 下发，浏览器端 `loader.ts` 用 `new Function` 执行。可 `require`：

- `react`（React 18，hooks 等）
- `react-router-dom`（`Link`、`useNavigate`、`useParams`、`useSearchParams` 等）
- `runtime`：`{ api, h, React }`。`api(path, { method, query, body, headers })` 封装 `fetch`，解析 JSON，非 2xx 抛出带 `status` 的 `Error`
- 共享代码文件：`require('components/Badge')`、`require('components/Badge.jsx')` 等
- 页面默认导出 React 组件：`module.exports = 函数组件`

示例（页面 `about`，路由 `/about/:name`）：

```jsx
const { useParams, Link } = require('react-router-dom');
const Badge = require('components/Badge');

module.exports = function About() {
  const { name } = useParams();
  return (
    <div className="page">
      <h1>关于</h1>
      <p>路由参数 name：<Badge>{name}</Badge></p>
      <Link className="btn" to="/">返回首页</Link>
    </div>
  );
};
```

共享代码 `components/Badge.jsx`：

```jsx
module.exports = function Badge({ children }) {
  return <span className="badge">{children}</span>;
};
```

客户端自带基础样式（`.page`、`.hero`、`.btn`、`.input`、`.toolbar`、`.list`、`.list-item`、`.badge`、`.card`、`.muted`、`.error` 等，见 `packages/client/src/styles.css`）。编译或加载失败会在页面上显示错误信息（页面加载失败 / 页面渲染出错）。

## 共享代码与接口/定时任务

### 共享代码（`module`）

共享代码是普通 CommonJS 模块，按文件路径组织，可导出多个成员：

```js
// lib/todos.js
const db = require('db');
const { requireText } = require('./validate');   // 相对共享文件路径

const todos = db.model('todos');

exports.list = () => todos.list();
exports.create = (input) => {
  todos.create({ text: requireText(input && input.text, '待办内容'), done: false });
  return todos.list();
};
```

- 不能加载 Node 内置模块或 npm 包；可使用虚拟模块 `db`。
- 每次接口调用、定时任务执行或手动运行都创建新的模块会话（同一会话内共享模块缓存；循环依赖按 CJS 语义返回部分导出），保存代码后立即生效。

### 接口（`endpoint`）与定时任务（`cron`）

接口与定时任务的代码就是各自记录里的 `code`，没有单独的函数名字段；代码需要导出一个处理函数（`module.exports = 函数` 或 `exports.main = 函数`），签名为 `(ctx) => result` 或 `async (ctx) => result`：

```js
// 接口：GET /api/hello
module.exports = async (ctx) => {
  const name = String(ctx.query.name || 'World');
  return { message: '你好，' + name + '！' };
};
```

```js
// 接口：POST /api/todos
const todos = require('lib/todos');

module.exports = async (ctx) => ({ items: todos.create(ctx.body) });
```

```js
// 定时任务：*/30 * * * *
const db = require('db');

module.exports = async (ctx) => {
  const count = db.model('todos').count();
  ctx.log('心跳：当前待办数量', count);
  return { todos: count, at: new Date().toISOString() };
};
```

`ctx` 内容：

- HTTP 接口：`method, path, params, query, body, headers, db, log(...)`
- 定时任务：`trigger ('cron' | 'manual'), job { id, name, schedule }, db, log(...)`

返回值序列化为 JSON；返回 `undefined` 时响应 204；抛出的错误若带数字 `status` 属性则作为 HTTP 状态码，否则为 500。

- 接口：运行时按 `method + path` 匹配 endpoint 记录，加载该记录最新的 `code` 执行。没有命中的请求：`GET` 交给客户端 SPA 路由（最终可能显示 404 页面），其他方法返回 404 JSON。
- 定时任务：运行时监听数据中心变化，自动重建或停止 node-cron 任务；到点或手动触发时加载该记录最新的 `code` 执行。状态（最近运行时间、返回值、错误、耗时、运行中）保存在内存中，后台可查看并「立即运行」。

### 数据库 API

```js
const db = require('db');          // 模块内；ctx.db 等价
const todos = db.model('todos');   // 模型不存在时抛错
todos.list();                      // -> 行数组
todos.get(id);                     // -> 行 | null
todos.create({ text: 'x' });       // 按模型字段校验、填默认值，返回新行
todos.update(id, { done: true });  // 局部更新，返回新行
todos.remove(id);                  // -> boolean
todos.count();                     // -> number
db.models();                       // -> 模型名数组
```

保存时按模型字段校验类型与 `required`（`required` 字符串字段的空字符串视为未填）；未在模型中定义的字段会被忽略；模型字段为空数组时接受任意字段。`create` 时 `required` 字段缺失会抛错，非必填字段使用 `default`。

## 管理后台

顶栏导航，全部浅色主题（Monaco 使用 `vs` 主题）：

- **页面 / 接口 / 定时任务**：左侧列表（页面显示路由与标题，接口显示 `方法 路径`，定时任务显示 Cron 表达式）；点击后右侧直接是 Monaco 代码编辑器。顶部操作：
  - 「新建」弹窗填写元数据，创建后带默认代码模板并进入编辑；
  - 「元数据」弹窗修改配置（页面：路由、标题；接口：方法、路径；定时任务：Cron 表达式、启用），保存时同时保存当前编辑器里的代码；
  - 「保存」（Ctrl+S）保存代码、「删除」；
  - 页面有「预览」（先保存再打开对应路由）；接口底部有 `ctx` JSON 测试调用；定时任务底部显示调度状态并可「立即运行」。
- **代码**：共享代码专用编辑器。左侧为 `module` 文件的文件树（前端组件 `.jsx`、后端模块 `.js`），页面、接口、定时任务不出现在这里。新建时输入路径（未写扩展名自动补 `.js`，写 `.jsx` 则生成前端组件模板、共享组件可自行输入 `.jsx` 路径）；`.js` 共享模块可在底部指定函数名和 `ctx` JSON 运行，`.jsx` 不显示运行区。
- **数据库**：模型列表与新建/删除；「数据」页表格支持搜索、新增/编辑/删除记录，顶部有记录数、字段数、今日新增与最近 7 天新增柱状图；「模型定义」页用 Monaco 编辑字段数组 JSON。

## 运行时 API（`/__platform`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__platform/data?type=` | 数据中心记录列表（可按类型过滤） |
| POST | `/__platform/data` | 保存记录（有 `id` 更新，无 `id` 创建并自动生成 `id`；页面/接口/定时任务的 `name` 自动派生） |
| DELETE | `/__platform/data/:id` | 删除记录；删除模型时同时删除其数据表 |
| GET | `/__platform/bootstrap` | 客户端启动数据 `{ app, pages: [{ id, config, code, error }], modules: [{ name, code, error }] }`，前端代码已编译为 CJS |
| POST | `/__platform/run` | 运行代码：`{ file, handler, ctx }` 运行共享模块指定函数，或 `{ recordId, ctx }` 运行接口/定时任务记录的代码；返回 `{ ok, result 或 error, durationMs }` |
| GET | `/__platform/crons` | 定时任务状态列表 |
| POST | `/__platform/crons/:id/run` | 立即运行定时任务 |
| GET | `/__platform/db/:model/rows` | 模型记录与全部行 |
| POST | `/__platform/db/:model/rows` | 新增行（无 `id`）或更新行（有 `id`） |
| DELETE | `/__platform/db/:model/rows/:id` | 删除行 |

## 开发

```bash
npm run typecheck   # 运行时、客户端、后台类型检查
npm run build       # 构建 client 与 admin 到各自 dist/
npm start           # 启动运行时
```

说明：

- 修改 `packages/client` 或 `packages/admin` 源码后需要重新构建并刷新浏览器；修改数据中心里的代码（页面、共享模块、接口、定时任务）不需要重启，刷新浏览器即可。
- 平台按本地开发工具设计：默认只监听 `127.0.0.1`，没有鉴权；代码在运行时进程内通过 `new Function` 执行，不是安全沙箱。
