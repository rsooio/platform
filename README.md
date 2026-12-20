# Platform

基于数据中心的 Web 可视化开发平台。页面、组件、后端模块、接口、定时任务、数据模型都是数据中心里的记录；客户端启动时先加载数据，再组装成 React 应用并渲染。仓库里不包含任何写死的业务页面。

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
首次启动自动写入种子数据（示例页面、组件、模块、接口、定时任务、数据模型）。数据保存在 `data/store.json` 与 `data/db.json`。

## 目录结构

```
packages/
  runtime/   服务端运行时（TypeScript，由 Node 直接运行）
    src/store.ts     数据中心：记录 CRUD、校验、持久化
    src/db.ts        数据库：模型数据行 CRUD、类型校验、持久化
    src/modules.ts   自定义 CJS 模块系统（虚拟文件系统）
    src/cron.ts      定时调度（node-cron）与任务状态
    src/compile.ts   esbuild 将前端 JSX 编译为 CJS
    src/server.ts    Hono：平台 API、用户接口分发、静态托管
    src/seed.ts      种子数据
    src/main.ts      启动入口
  client/   客户端运行时（Vite + React 18 + react-router-dom）
    src/main.tsx     启动：拉取 bootstrap 数据 -> 组装 -> 渲染
    src/loader.ts    浏览器端 CJS 加载器
    src/app.tsx      按页面数据生成路由表，交给 React Router 渲染
    src/runtime.ts   提供给用户代码的 api 封装
  admin/    管理后台（Vite + React + Tailwind CSS + Monaco + lucide-react）
```

## 运行机制

- **运行时**：维护数据中心与数据库；按名称/路径加载模块；把 HTTP 请求分发给绑定的接口函数；按 cron 表达式调度绑定的任务；用 esbuild 编译前端页面和组件，通过 `/__platform/bootstrap` 下发给客户端；托管客户端和管理后台。
- **客户端**：页面打开时先 `GET /__platform/bootstrap`，拿到页面/组件数据（已编译成 CJS）。`createLoader` 把它们注册成可按名称或相对路径 `require` 的模块；`app.tsx` 用页面配置生成 React Router 路由表；然后交给 React 渲染。路由变化由 React Router 处理，未匹配的路径显示 404。
- **管理后台**：数据中心（页面、组件、接口、定时任务）、代码编辑中心（模块虚拟文件系统）、数据库（模型定义、数据表格、统计可视化）。

## 数据模型

所有记录结构统一为 `{ id, type, name, config, code, createdAt, updatedAt }`。

| type | 说明 | config | code |
| --- | --- | --- | --- |
| `page` | 前端页面，绑定路由 | `{ route, title }` | React 组件（JSX） |
| `component` | 可复用的 React 组件 | `{}` | React 组件（JSX） |
| `module` | 后端模块，`name` 为虚拟文件路径 | `{}` | CommonJS |
| `endpoint` | 把模块函数绑定到 HTTP 接口 | `{ method, path, module, handler }` | — |
| `cron` | 把模块函数绑定到定时任务 | `{ schedule, module, handler, enabled }` | — |
| `model` | 数据模型定义 | `{ fields: [{ name, type, label?, required?, default? }] }` | — |

- `page.name` / `component.name`：字母、数字、下划线和短横线；`page.config.route` 唯一且不能使用 `/admin`、`/__*`、`/assets` 等保留路径。
- `module.name`：虚拟文件路径，以 `.js` 结尾，例如 `todos.js`、`lib/validate.js`；`db.js` 为保留名。
- `endpoint`：`method + path` 唯一；`path` 支持 `:param` 占位（如 `/api/todos/:id`）；`handler` 缺省为 `main`。
- `cron.schedule` 使用 node-cron 语法（5 段，或 6 段且第一段为秒）。
- `model.name`：字母、数字、下划线且不以数字开头；字段类型 `string / text / number / boolean / date / json`，`id / createdAt / updatedAt` 为保留字段。

模型的数据行单独保存在数据库（`data/db.json`），行结构为 `{ id, ...字段, createdAt, updatedAt }`。

## 客户端代码（页面与组件）

页面和组件是 JSX + CJS。服务端用 esbuild 转成 CJS 下发，浏览器端 `loader.ts` 用 `new Function` 执行。可 `require` 的模块：

- `react`（React 18，hooks 等）
- `react-router-dom`（`Link`、`useNavigate`、`useParams`、`useSearchParams` 等）
- `runtime`：`{ api, h, React }`。`api(path, { method, query, body, headers })` 封装 `fetch`，解析 JSON，非 2xx 抛出带 `status` 的 `Error`
- `component:组件名` 或相对路径 `./组件名`
- 页面/组件默认导出组件：`module.exports = 函数组件`（也支持 `default` 导出）

示例：

```jsx
const { useState, useEffect } = require('react');
const { Link } = require('react-router-dom');
const { api } = require('runtime');

module.exports = function Todos() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    api('/api/todos').then((res) => setItems(res.items));
  }, []);
  return (
    <div className="page">
      <h1>待办事项</h1>
      <ul className="list">
        {items.map((item) => <li key={item.id} className="list-item">{item.text}</li>)}
      </ul>
      <Link className="btn" to="/">返回首页</Link>
    </div>
  );
};
```

客户端自带基础样式（`.page`、`.hero`、`.btn`、`.input`、`.toolbar`、`.list`、`.list-item`、`.badge`、`.card`、`.muted`、`.error` 等，见 `packages/client/src/styles.css`）。编译或加载失败会在页面上显示错误信息（页面加载失败 / 页面渲染出错）。

## 后端模块（自定义 CJS 模块系统）

后端逻辑不是常规 Node 应用，模块就是数据中心的 `module` 记录：

- 用 CommonJS 写法：`exports.foo = ...`、`module.exports = ...`，通过 `require` 引用其他模块。
- `require` 模拟文件系统：`require('./lib/validate')` 相对当前模块文件所在目录解析，`require('lib/validate')` 从根解析；`.js` 可省略，目录默认 `index.js`。
- 模块之间在一次调用内共享加载缓存（循环依赖按 CJS 语义返回部分导出）。
- 不能加载 Node 内置模块或 npm 包。额外提供虚拟模块 `db`（`require('db')`）。
- 每次接口调用或定时任务执行都用最新数据创建新的模块会话，保存后立即生效。

被绑定的函数签名为 `(ctx) => result` 或 `async (ctx) => result`：

```js
const db = require('db');
const { requireText } = require('./lib/validate');

exports.create = async (ctx) => {
  const text = requireText(ctx.body && ctx.body.text, '待办内容');
  db.model('todos').create({ text, done: false });
  return { items: db.model('todos').list() };
};
```

`ctx` 内容：

- HTTP 接口：`method, path, params, query, body, headers, db, log(...)`
- 定时任务：`trigger ('cron' | 'manual'), job { id, name, schedule }, db, log(...)`

返回值序列化为 JSON；返回 `undefined` 响应 204；抛出的错误若带数字 `status` 属性则作为 HTTP 状态码，否则为 500。`handler` 解析顺序：优先 `exports[handler]`；如果模块整体导出的是函数，则 `handler` 为 `main` 或 `default` 时使用它；`handler` 缺省为 `main`。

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

- **接口**：运行时按 `method + path` 匹配 endpoint 记录，调用 `module` 上的 `handler`。没有命中的请求：`GET` 交给客户端 SPA 路由（最终可能显示 404 页面），其他方法返回 404 JSON。
- **定时任务**：运行时监听数据中心变化，自动重建/停止 node-cron 任务。任务状态（最近运行时间、返回值、错误、耗时、运行中）保存在内存中，后台可查看并「立即运行」；`enabled: false` 时停止调度。
- 后台「接口」页的「运行」与代码编辑中心的「运行」都通过 `/__platform/run` 调用同一个模块执行通道；有未保存修改时会先保存再执行。

## 管理后台

- **数据中心**：页面、组件、接口、定时任务的列表、配置表单、Monaco 代码编辑、保存（Ctrl+S）、删除。页面支持「预览」（先保存再打开对应路由）；接口支持填写 `ctx` JSON 测试调用；定时任务显示调度状态并可立即运行。
- **代码**：模块虚拟文件系统的文件树（由模块路径自动生成目录）、新建文件（输入路径，自动补 `.js`）、重命名、编辑、保存、删除；底部输入函数名与 `ctx` JSON 直接运行模块。
- **数据库**：模型列表、新建模型（名称 + 字段定义 JSON）、删除模型（同时删除数据表）；「数据」页表格支持搜索、新增/编辑/删除记录，顶部有记录数、字段数、今日新增与最近 7 天新增柱状图；「模型定义」页用 Monaco 编辑字段数组 JSON。

## 运行时 API（`/__platform`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__platform/data?type=` | 数据中心记录列表（可按类型过滤） |
| POST | `/__platform/data` | 保存记录（有 `id` 更新，无 `id` 创建并自动生成 `id`） |
| DELETE | `/__platform/data/:id` | 删除记录；删除模型时同时删除其数据表 |
| GET | `/__platform/bootstrap` | 客户端启动数据 `{ app, pages, components }`，前端代码已编译为 CJS |
| POST | `/__platform/run` | 运行模块函数 `{ module, handler, ctx }` → `{ ok, result 或 error, durationMs }` |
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

- 修改 `packages/client` 或 `packages/admin` 源码后需要重新构建并刷新浏览器；修改数据中心里的页面、组件、模块代码不需要重启，刷新浏览器即可。
- 平台按本地开发工具设计：默认只监听 `127.0.0.1`，没有鉴权；模块代码在运行时进程内通过 `new Function` 执行，不是安全沙箱。
