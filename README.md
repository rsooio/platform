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
    src/store.ts     数据中心：记录 CRUD、校验、持久化
    src/db.ts        数据库：模型数据行 CRUD、类型校验、持久化
    src/modules.ts   后端 CJS 模块系统（虚拟文件系统）
    src/cron.ts      定时调度（node-cron）与任务状态
    src/compile.ts   esbuild 将前端 JSX 编译为 CJS
    src/server.ts    Hono：平台 API、用户接口分发、静态托管
    src/seed.ts      种子数据
    src/main.ts      启动入口
  client/   客户端运行时（Vite + React 18 + react-router-dom）
    src/main.tsx     启动：拉取 bootstrap 数据 -> 组装 -> 渲染
    src/loader.ts    浏览器端 CJS 加载器（前端文件空间）
    src/app.tsx      按页面数据生成路由表，交给 React Router 渲染
    src/runtime.ts   提供给用户代码的 api 封装
  admin/    管理后台（Vite + React + Tailwind CSS + Monaco + lucide-react）
```

## 运行机制

- **运行时**：维护数据中心与数据库；按文件路径加载模块；把 HTTP 请求分发给绑定的接口函数；按 cron 表达式调度绑定的任务；用 esbuild 编译前端页面和共享代码，通过 `/__platform/bootstrap` 下发给客户端；托管客户端和管理后台。
- **客户端**：页面打开时先 `GET /__platform/bootstrap`，拿到页面与共享代码文件（已编译成 CJS）。`createLoader` 把它们注册为可按路径 `require` 的模块；`app.tsx` 用页面配置生成 React Router 路由表，然后交给 React 渲染。未匹配的路径显示 404。
- **管理后台**：顶栏导航（页面、接口、定时任务、代码、数据库），浅色界面。页面、接口、定时任务都通过 Monaco 代码编辑器编辑；「代码」是合并后的文件树，也是编写共享代码（组件、工具函数、后端模块）的位置；「数据库」管理模型定义与数据。

## 数据模型

所有记录结构统一为 `{ id, type, name, config, code, createdAt, updatedAt }`。

| type | name | config | code |
| --- | --- | --- | --- |
| `page` | 文件路径（如 `pages/home.jsx`） | `{ route, title }` | React 页面组件（JSX） |
| `module` | 共享代码文件路径（如 `components/Badge.jsx`、`lib/todos.js`） | `{}` | CommonJS；前端共享代码可用 JSX |
| `endpoint` | 后端文件路径（如 `api/hello.js`） | `{ method, path, handler }` | CommonJS，导出处理函数 |
| `cron` | 后端文件路径（如 `jobs/heartbeat.js`） | `{ schedule, handler, enabled }` | CommonJS，导出任务函数 |
| `model` | 模型名（如 `todos`） | `{ fields: [{ name, type, label?, required?, default? }] }` | — |

**文件空间**：`page / module / endpoint / cron` 共用同一个虚拟文件空间，文件路径全局唯一。组件不再单独成类——共享组件、hooks、工具函数都是 `module` 文件。前后端不强制目录前缀，由用户自行约定分离；运行时按环境使用自己的文件池：

- 前端文件池：`page` + `module`（前端共享代码，如 React 组件 `components/Badge.jsx`、工具 `utils/format.jsx`），可在浏览器端 `require`；
- 后端文件池：`module` + `endpoint` + `cron`（如 `lib/todos.js`、`api/*.js`、`jobs/*.js`），可在 Node 端 `require`。

同一份 `module` 文件会经 esbuild 编译后随 bootstrap 下发，也原样进入后端文件池。约定前端共享代码用 `.jsx`（可写 JSX），后端共享代码用 `.js`（纯 CJS），不要跨环境 `require`。

文件路径规则：以 `.js` 或 `.jsx` 结尾，每段只含字母、数字、`_`、`.`、`-`，不能有 `.`/`..` 段；`db.js` 与 `db/index.js` 为保留名（对应虚拟模块 `db`）。

其他校验：

- `page.config.route` 唯一，不能使用 `/admin`、`/__*`、`/assets` 等保留路径。
- `endpoint`：`method + path` 唯一；`path` 支持 `:param`（如 `/api/todos/:id`）；`handler` 缺省为 `main`。
- `cron.schedule` 使用 node-cron 语法（5 段，或 6 段且第一段为秒）。
- `model`：名称只能包含字母、数字、下划线且不以数字开头；字段类型 `string / text / number / boolean / date / json`，`id / createdAt / updatedAt` 为保留字段。

模型的数据行单独保存在数据库（`data/db.json`），行结构为 `{ id, ...字段, createdAt, updatedAt }`。

## 客户端代码（页面与共享代码）

页面（`page`）和前端共享代码（`module` 文件，通常是 React 组件、hooks 或工具函数）都是 JSX + CJS。服务端用 esbuild 转成 CJS 下发，浏览器端 `loader.ts` 用 `new Function` 执行。可 `require`：

- `react`（React 18，hooks 等）
- `react-router-dom`（`Link`、`useNavigate`、`useParams`、`useSearchParams` 等）
- `runtime`：`{ api, h, React }`。`api(path, { method, query, body, headers })` 封装 `fetch`，解析 JSON，非 2xx 抛出带 `status` 的 `Error`
- 前端文件空间中的其他文件（`page` 或 `module`）：相对路径 `require('../components/Badge')` 或根路径 `require('components/Badge')`；省略扩展名时依次尝试 `.jsx`、`.js`、`/index.jsx`、`/index.js`
- 页面默认导出 React 组件：`module.exports = 函数组件`

示例中的 `components/Badge.jsx` 就是一个共享 `module` 文件：

```jsx
module.exports = function Badge({ children }) {
  return <span className="badge">{children}</span>;
};
```

示例（`pages/about.jsx`）：

```jsx
const { useParams, Link } = require('react-router-dom');
const Badge = require('../components/Badge');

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

客户端自带基础样式（`.page`、`.hero`、`.btn`、`.input`、`.toolbar`、`.list`、`.list-item`、`.badge`、`.card`、`.muted`、`.error` 等，见 `packages/client/src/styles.css`）。编译或加载失败会在页面上显示错误信息（页面加载失败 / 页面渲染出错）。

## 后端模块（CJS 模块系统）

后端逻辑不运行在常规 Node 应用里。后端文件池中的每个文件（`module`、`endpoint`、`cron` 记录）都是普通 CJS 模块（前端共享组件同样是 `module` 文件，但不会在后端被 `require`）：

- 用 CommonJS 写法：`exports.foo = ...`、`module.exports = ...`，通过 `require` 引用其他后端文件。
- `require` 模拟文件系统：`require('./validate')`、`require('../lib/todos')` 相对当前文件所在目录解析，`require('lib/todos')` 从根解析；`.js` 可省略，目录默认 `index.js`。
- 同一次调用内共享加载缓存（循环依赖按 CJS 语义返回部分导出）。
- 不能加载 Node 内置模块或 npm 包；额外提供虚拟模块 `db`（`require('db')`）。
- 每次接口调用、定时任务执行或手动运行都用最新数据创建新的模块会话，保存代码后立即生效。

**接口与定时任务的代码就在各自文件里**，`config.handler` 选择导出的函数（缺省 `main`）；模块整体导出函数时，`handler` 为 `main`/`default` 均可使用它。被绑定的函数签名为 `(ctx) => result` 或 `async (ctx) => result`：

```js
// api/todos/create.js（endpoint: POST /api/todos, handler: main）
const todos = require('../../lib/todos');

exports.main = async (ctx) => ({ items: todos.create(ctx.body) });
```

```js
// lib/todos.js（共享模块）
const db = require('db');
const { requireText } = require('./validate');

const todos = db.model('todos');

exports.create = (input) => {
  todos.create({ text: requireText(input && input.text, '待办内容'), done: false });
  return todos.list();
};
```

`ctx` 内容：

- HTTP 接口：`method, path, params, query, body, headers, db, log(...)`
- 定时任务：`trigger ('cron' | 'manual'), job { id, name, schedule, file }, db, log(...)`

返回值序列化为 JSON；返回 `undefined` 时响应 204；抛出的错误若带数字 `status` 属性则作为 HTTP 状态码，否则为 500。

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

## 接口与定时任务

- **接口**：运行时按 `method + path` 匹配 endpoint 记录，用该记录的文件名（`name`）加载模块，调用 `config.handler`（缺省 `main`）。没有命中的请求：`GET` 交给客户端 SPA 路由（最终可能显示 404 页面），其他方法返回 404 JSON。
- **定时任务**：运行时监听数据中心变化，自动重建或停止 node-cron 任务；触发时加载对应记录的文件并调用 `config.handler`。状态（最近运行时间、返回值、错误、耗时、运行中）保存在内存中，后台可查看并「立即运行」；`enabled: false` 时停止调度。
- 后台接口页的「运行」与代码视图的「运行」都通过 `/__platform/run` 执行，参数为 `{ file, handler, ctx }`；有未保存修改时会先保存。

## 管理后台

顶栏导航，全部浅色主题（Monaco 使用 `vs` 浅色主题）：

- **页面**：文件路径、路由、标题配置 + Monaco 代码编辑；保存（Ctrl+S）、删除、预览（先保存再打开对应路由）。
- **接口**：文件路径、方法、路径、函数配置 + Monaco 代码编辑；底部填写 `ctx` JSON 测试调用。
- **定时任务**：文件路径、Cron 表达式、函数、启用配置 + Monaco 代码编辑；显示调度状态并可立即运行。
- **代码**：所有代码文件的合并文件树（按类型用图标区分：页面、接口、定时任务、模块），用于编写共享代码（React 组件、工具函数、后端模块）和修改任意代码文件；新建文件时选择类型（页面、接口、定时任务、模块）并输入路径（页面自动补 `.jsx`，其余补 `.js`，共享组件可自行输入 `.jsx` 路径）；`.js` 类型的模块、接口、定时任务文件可在底部指定函数名和 `ctx` JSON 直接运行。
- **数据库**：模型列表与新建/删除；「数据」页表格支持搜索、新增/编辑/删除记录，顶部有记录数、字段数、今日新增与最近 7 天新增柱状图；「模型定义」页用 Monaco 编辑字段数组 JSON。

## 运行时 API（`/__platform`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__platform/data?type=` | 数据中心记录列表（可按类型过滤） |
| POST | `/__platform/data` | 保存记录（有 `id` 更新，无 `id` 创建并自动生成 `id`） |
| DELETE | `/__platform/data/:id` | 删除记录；删除模型时同时删除其数据表 |
| GET | `/__platform/bootstrap` | 客户端启动数据 `{ app, pages, modules }`，前端代码已编译为 CJS |
| POST | `/__platform/run` | 运行模块函数 `{ file, handler, ctx }` → `{ ok, result 或 error, durationMs }` |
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
- 平台按本地开发工具设计：默认只监听 `127.0.0.1`，没有鉴权；模块代码在运行时进程内通过 `new Function` 执行，不是安全沙箱。
