# Platform

配置中心平台：管理多个应用的页面、接口、定时任务配置，平台级共享代码与共享数据库；按 `appKey` 对外提供完整配置包与数据 API；后台内置页面预览与按需测试。**应用运行不在本平台内**（不对外提供应用页面、不执行对外接口、不自动调度定时任务）。

## 快速开始

要求 Node.js ≥ 24（直接运行 TypeScript）与 npm。

```bash
npm install
npm run build   # 构建管理后台与预览渲染器
npm start       # 启动配置中心
```

- 管理后台：http://127.0.0.1:3000/admin （`/` 重定向到 `/admin/apps`）
- 应用列表：http://127.0.0.1:3000/admin/apps

环境变量：`PORT`（默认 `3000`）、`HOST`（默认 `127.0.0.1`）、`DATA_DIR`（默认 `./data`）。
首次启动写入种子数据：默认应用 `demo`（标题 `示例应用`）及其页面/接口/定时任务，共享代码，数据模型 `todos` 与两条示例数据。数据保存在 `data/store.json` 与 `data/db.json`。
已有旧数据（无应用归属）启动时自动归入第一个应用（没有应用时创建 `demo`）。

## 目录结构

```
packages/
  runtime/   配置中心运行时（TypeScript，由 Node 直接运行）
    src/store.ts     数据中心：记录 CRUD、校验、持久化（app / page / module / endpoint / cron / model）
    src/db.ts        共享数据库：模型数据行 CRUD、类型校验、持久化
    src/modules.ts   后端代码执行（共享代码文件池 + 记录代码内联执行，esbuild 转 CJS）
    src/cron.ts      定时任务状态与后台单次执行（不做自动调度）
    src/compile.ts   esbuild 将前端 TSX/JSX（TS 或 JS）编译为 CJS
    src/server.ts    Hono：数据中心 API、配置获取、数据 API、预览 API、后台按需测试、后台静态托管
    src/seed.ts      种子数据与旧数据迁移
    src/main.ts      启动入口
  client/   预览渲染器（Vite + React 18 + react-router-dom）
    src/main.tsx     解析 /__preview/<appKey>/...，加载预览 bootstrap，设置预览接口前缀
    src/loader.ts    浏览器端 CJS 加载器（共享代码文件池 + 页面入口）
    src/app.tsx      按页面配置生成 React Router 路由表（basename = /__preview/<appKey>）
    src/runtime.ts   api() 封装（预览中自动加 /__platform/preview/<appKey> 前缀）
  admin/    管理后台（Vite + React + Tailwind CSS + Monaco + lucide-react + react-router-dom）
```

## 平台边界

- **配置中心（本平台）**：应用与页面/接口/定时任务的配置、共享代码、共享数据库、后台按需测试（接口测试、共享代码运行、立即运行定时任务）、后台内页面预览、对外配置获取 API、共享数据 API。
- **不在本平台**：应用的对外页面托管、对外接口分发、定时任务自动调度。外部运行时通过 `GET /__platform/config/:appKey` 获取完整配置包，通过 `/__data/:model` 读写共享数据库。
- **预览**：后台内以 iframe 面板渲染页面（`/__preview/<appKey>/<route>`）。预览时页面里的 `api('/api/...')` 调用由平台按当前应用的接口配置临时执行（`/__platform/preview/<appKey>/*`），仅用于预览，不对外提供服务。
- **按需测试**：接口「运行」、定时任务「立即运行」、共享代码「运行」都在后台按需执行一次；定时任务只保存配置，不自动触发。

## 数据模型

所有记录结构统一为 `{ id, type, name, config, code, createdAt, updatedAt }`，属于应用的记录另有 `appKey`。

| type | name | config | code | 归属 |
| --- | --- | --- | --- | --- |
| `app` | 应用标识 `appKey`（如 `demo`、`shop`） | `{ title }` | — | 平台 |
| `page` | 自动派生为 `route`（应用内唯一） | `{ route, title }` | React 页面组件（TSX/JSX） | 应用 |
| `endpoint` | 自动派生为 `METHOD path`（应用内唯一） | `{ method, path }` | 导出处理函数 | 应用 |
| `cron` | 自动派生为 `schedule` | `{ schedule, enabled }` | 导出处理函数 | 应用 |
| `module` | 共享代码文件路径（全局唯一，如 `lib/todos.ts`、`components/Badge.tsx`） | `{}` | 共享代码（TS/TSX/JS/JSX） | 平台共享 |
| `model` | 模型名（全局唯一，如 `todos`） | `{ fields: [{ name, type, label?, required?, default? }] }` | — | 平台共享 |

- `appKey`：字母、数字、下划线、短横线，以字母或数字开头。应用可新建、编辑 `appKey` 与标题；**不可删除**。修改 `appKey` 时，属于它的页面/接口/定时任务的 `appKey` 自动级联更新。
- 页面 `route` 在应用内唯一，不能使用 `/admin`、`/__*`、`/assets` 等保留路径；接口 `method + path` 在应用内唯一；`path` 支持 `:param`；定时任务 `schedule` 使用 node-cron 语法（配置校验用，不自动调度），允许重复。
- 共享代码 `module` 路径以 `.js`、`.jsx`、`.ts` 或 `.tsx` 结尾，每段只含字母、数字、`_`、`.`、`-`，不能有 `.`/`..` 段；`db.*` 与 `db/index.*` 为保留名。共享代码路径全局唯一、跨应用复用。
- 数据模型与行数据平台级共享、跨应用复用。行结构 `{ id, ...字段, createdAt, updatedAt }`，保存于 `data/db.json`。模型名只能包含字母、数字、下划线且不以数字开头；字段类型 `string / text / number / boolean / date / json`，`id / createdAt / updatedAt` 为保留字段。

## 代码写法和运行规则

### ESM 写法 + CJS 模块模型

用户代码统一用 ESM 写法（`import ... from`、`export default`、`export function`），运行时仍按 CJS 模块模型加载：esbuild 把代码转成 CJS（`format: 'cjs'`），模块系统用 `require` / `module.exports` 语义解析与缓存；`require(...)` 与 `module.exports` 仍可用。esbuild 只剥离类型、不做类型检查，可写类型标注、`interface`、泛型与 `import type`。

- 前端（预览渲染器）：页面与共享代码经 `tsx` loader 编译成 CJS 下发，浏览器端 loader 执行。
- 后端（后台按需测试 / 预览接口执行）：共享代码 `.js` 走 `js` loader、`.jsx` 走 `jsx` loader、`.ts/.tsx` 剥离类型；接口/定时任务记录代码按 `ts` 编译。
- 共享代码文件池全局共用；页面与接口/定时任务导入共享代码时从共享文件空间根路径解析（`import Badge from 'components/Badge'`、`import { create } from 'lib/todos'`）；共享代码文件之间可以相对路径导入（`import { requireText } from './validate'`）。省略扩展名时前端依次尝试 `.tsx`、`.ts`、`.jsx`、`.js` 及 `/index.*`，后端依次尝试 `.ts`、`.tsx`、`.js`、`.jsx` 及 `/index.*`。
- 不能加载 Node 内置模块或 npm 包；额外提供虚拟模块 `db`（`import db from 'db'` 或 `import { model, models } from 'db'`）。
- 同一份 `module` 文件会随预览 bootstrap 下发（供页面使用），也进入后端模块池（供共享代码/接口/定时任务测试使用）；约定前端共享代码用 `.tsx`/`.jsx`，后端共享代码用 `.ts`/`.js`，由用户按目录与扩展名分离。

### 页面（`page`）

页面是前端文件空间中的页面代码（没有文件路径），默认导出 React 组件。可用：

- `react`（React 18，hooks 等，支持默认导入 `import React` 与命名导入）
- `react-router-dom`（`Link`、`useNavigate`、`useParams`、`useSearchParams` 等）
- `runtime`：`import { api } from 'runtime'`。`api<T>(path, { method, query, body, headers })` 封装 `fetch`；预览中自动加上 `/__platform/preview/<appKey>` 前缀，页面代码写 `api('/api/todos')` 即可
- 共享代码：`import Badge from 'components/Badge'` 等

示例（路由 `/about/:name`）：

```tsx
import { useParams, Link } from 'react-router-dom';
import Badge from 'components/Badge';

export default function About() {
  const { name } = useParams();
  return (
    <div className="page">
      <h1>关于</h1>
      <p>路由参数 name：<Badge>{name}</Badge></p>
      <Link className="btn" to="/">返回首页</Link>
    </div>
  );
}
```

客户端自带基础样式（`.page`、`.hero`、`.btn`、`.input`、`.toolbar`、`.list`、`.list-item`、`.badge`、`.card`、`.muted`、`.error` 等，见 `packages/client/src/styles.css`）。编译或加载失败会在预览中显示错误信息。

### 共享代码（`module`）

共享代码用 ESM 写法，按文件路径组织，可导出多个成员；所有代码（包括 `.js`）都会先经 esbuild 编译为 CJS 再按 CJS 模块模型加载：

```ts
// lib/todos.ts
import db from 'db';
import { requireText } from './validate';

const todos = db.model('todos');

export function list() {
  return todos.list();
}

export function create(input: any) {
  todos.create({ text: requireText(input && input.text, '待办内容'), done: false });
  return todos.list();
}
```

每次调用/测试/预览接口执行都创建新的模块会话（同一会话内共享模块缓存；循环依赖按 CJS 语义返回部分导出），保存后立即生效。

### 接口（`endpoint`）与定时任务（`cron`）

接口与定时任务的代码就是各自记录里的 `code`，没有单独的函数名字段；代码按 TypeScript 编译，用 ESM 写法导出一个处理函数：`export default (ctx: EndpointContext) => ...` 或 `export async function main(ctx: EndpointContext) { ... }`（定时任务用 `CronContext`）。

```ts
// 接口：GET /api/hello
export default async (ctx: EndpointContext) => {
  const name = String(ctx.query.name || 'World');
  return { message: '你好，' + name + '！' };
};
```

```ts
// 接口：POST /api/todos
import { create } from 'lib/todos';

export default async (ctx: EndpointContext) => ({ items: create(ctx.body) });
```

```ts
// 定时任务：*/30 * * * *
import db from 'db';

export default async (ctx: CronContext) => {
  const count = db.model('todos').count();
  ctx.log('心跳：当前待办数量', count);
  return { todos: count, at: new Date().toISOString() };
};
```

`ctx` 内容：

- HTTP 接口：`method, path, params, query, body, headers, db, log(...)`
- 定时任务：`trigger ('manual')`, `job { id, name, schedule }`, `db, log(...)`

返回值序列化为 JSON；返回 `undefined` 时响应 204；抛出的错误若带数字 `status` 属性则作为响应状态码，否则为 500。

- **接口**：本平台不再对外分发接口请求。只有在「后台接口测试」或「预览时页面调用 `api()`」时，才按 `appKey` + `method + path` 匹配该应用的接口记录并执行。
- **定时任务**：本平台不自动调度。`schedule` 与 `enabled` 是给外部运行时的配置；后台「立即运行」按需执行一次并记录最近运行状态。

### 数据库 API

```ts
import db from 'db';               // 模块内；ctx.db 等价；也可 import { model, models } from 'db'
const todos = db.model('todos');   // 模型不存在时抛错（返回 Collection<Row>）
todos.list();                      // -> 行数组
todos.get(id);                     // -> 行 | null
todos.create({ text: 'x' });       // 按模型字段校验、填默认值，返回新行
todos.update(id, { done: true });  // 局部更新，返回新行
todos.remove(id);                  // -> boolean
todos.count();                     // -> number
db.models();                       // -> 模型名数组
```

保存时按模型字段校验类型与 `required`（`required` 字符串字段的空字符串视为未填）；未在模型中定义的字段会被忽略；模型字段为空数组时接受任意字段。`create` 时 `required` 字段缺失会抛错，非必填字段使用 `default`。

## 类型与模块解析

后台的 Monaco 编辑器启用了 TypeScript 语义检查，并由平台注入类型环境：

- **全局类型**（无需导入即可使用，也可 `import type { ... } from 'platform'`）：
  - `EndpointContext`：接口 `ctx`（`method, path, params, query, body, headers, db, log`）
  - `CronContext`：定时任务 `ctx`（`trigger, job { id, name, schedule }, db, log`）
  - `Db`、`Collection<T>`、`Row`：数据库 API 类型。`db.model('todos')` 返回 `Collection<Row>`；`db.model<MyRow>('todos')` 可指定行类型（`MyRow` 需继承 `Row`）
  - `ApiOptions`：`runtime.api` 的选项类型
- **模块类型**：`import db from 'db'`、`import { model, models } from 'db'`、`import { api } from 'runtime'`、`react`（hooks、默认导入）、`react-router-dom`（`Link`、`useParams`、`useSearchParams` 等）都有基础类型声明；`require`、`module.exports` 保留宽松声明以兼容 CJS 写法。
- **共享模块导入类型**：共享代码文件注册为 Monaco 虚拟文件（`file:///platform/<共享文件路径>`），以 `file:///platform` 为 baseUrl 解析模块；相对导入（`./validate`、`../components/Badge`）与根路径导入（`lib/todos`、`components/Badge`）都支持类型提示、定义跳转与导出推断，保存共享代码后类型信息更新。
- 编辑器模型路径：页面位于 `file:///platform/__views__/page-<id>.tsx`，接口/定时任务位于 `__views__/endpoint-<id>.ts` 与 `__views__/cron-<id>.ts`；共享代码编辑时的模型放在共享文件同目录的 `__editing__-*` 文件，共享文件本身由类型库提供（已保存版本），避免同 URI 冲突。
- 语义检查下，种子代码与新建模板（页面、接口、定时任务、共享 `.ts`/`.tsx`/`.js`/`.jsx`）均无错误标记。
- **转到定义（代码跳转）**：在编辑器中 `Ctrl/Cmd + 单击` 或 `F12`：
  - 共享模块中的符号（如接口里的 `create`、页面里的 `Badge`）→ 跳转到 `/admin/code/<共享文件路径>?line=..&column=..`，打开对应共享文件并定位到定义；
  - 平台内置类型（`EndpointContext`、`CronContext`、`db` 的类型等）→ 跳转到 `/admin/types?line=..` 并高亮对应类型声明行；
  - 当前文件内的定义由 Monaco 直接在编辑器内跳转。

## 管理后台

顶栏常驻应用切换器，全部浅色主题（Monaco 使用 `vs` 主题）。后台使用 URL 路由（`BrowserRouter`，basename `/admin`），支持刷新、直达链接与浏览器前进/后退：

| 路径 | 内容 |
| --- | --- |
| `/admin`（重定向到 `/admin/apps`） | 应用列表 |
| `/admin/apps` | 应用管理：新建、编辑 `appKey`/标题、进入、预览（不可删除） |
| `/admin/apps/:appKey/pages`、`/admin/apps/:appKey/pages/:id` | 当前应用的页面视图与选中记录 |
| `/admin/apps/:appKey/endpoints`、`/admin/apps/:appKey/endpoints/:id` | 当前应用的接口视图与选中记录 |
| `/admin/apps/:appKey/crons`、`/admin/apps/:appKey/crons/:id` | 当前应用的定时任务视图与选中记录 |
| `/admin/code`、`/admin/code/<共享文件路径>` | 平台级共享代码编辑器（可带 `?line=&column=`） |
| `/admin/database`、`/admin/database/:model` | 平台级数据库与当前模型（`?tab=schema` 打开模型定义） |
| `/admin/types` | 平台类型声明（可带 `?line=` 定位） |

- **顶栏**：应用（列表）、应用切换器（常驻下拉，切换时保留当前页面/接口/任务视图；在代码/数据库视图中切换到应用进入页面视图）、页面 / 接口 / 定时任务（当前应用）、代码 / 数据库（平台级）、刷新。
- **页面 / 接口 / 定时任务**：左侧列表按当前应用过滤；「新建」弹窗填写元数据并归属当前应用；「元数据」弹窗编辑配置；列表选择、新建、删除、共享文件重命名等都会更新 URL。接口底部可填写 `ctx` JSON 测试运行；定时任务底部显示状态并可「立即运行」（无自动调度）；页面顶部「预览」先保存再在后台内打开预览面板（iframe 加载 `/__preview/<appKey><route>`，可刷新/关闭）。
- **应用**：「新建应用」弹窗填写 appKey 与标题；编辑弹窗可修改 appKey（级联更新 `appKey`）与标题；无删除；卡片支持「进入」与「预览」（打开该应用首页的预览面板）。
- **代码**：共享代码专用编辑器，只展示和编辑 `module` 文件（按路径成树；`.tsx`/`.jsx` 前端组件、`.ts`/`.js` 模块），平台级、跨应用复用。新建输入路径（未写扩展名自动补 `.ts`；`.tsx`/`.jsx` 生成 ESM 组件模板，`.ts`/`.js` 生成 ESM 模块模板）；`.ts`/`.js` 可指定函数名和 `ctx` JSON 运行，`.tsx`/`.jsx` 不显示运行区。
- **数据库**：平台级共享。模型列表与新建/删除；「数据」页表格支持搜索、新增/编辑/删除记录，顶部有记录数、字段数、今日新增与最近 7 天新增柱状图；「模型定义」页用 Monaco 编辑字段数组 JSON。

## 对外接口

### 配置获取（供外部运行时）

`GET /__platform/config/:appKey` 返回该应用的完整配置包：

```json
{
  "app": { "key": "demo", "title": "示例应用" },
  "pages": [{ "id": "...", "name": "/", "config": { "route": "/", "title": "首页" }, "code": "...", "compiled": "..." }],
  "endpoints": [{ "id": "...", "name": "GET /api/hello", "config": { "method": "GET", "path": "/api/hello" }, "code": "...", "compiled": "..." }],
  "crons": [{ "id": "...", "name": "*/30 * * * *", "config": { "schedule": "*/30 * * * *", "enabled": true }, "code": "...", "compiled": "..." }],
  "modules": [{ "name": "components/Badge.tsx", "code": "...", "compiled": "..." }],
  "models": [{ "id": "...", "name": "todos", "config": { "fields": [] } }]
}
```

- `pages` / `endpoints` / `crons` 只包含该应用的记录；`modules`（全部共享代码）与 `models`（全部模型定义）为平台共享。
- `compiled` 是 esbuild 转成 CJS 后的代码（TSX/JSX automatic runtime；供前端执行的代码依赖 React 运行时与 `react/jsx-runtime`），`code` 为原始源码。
- 应用不存在返回 404。

### 共享数据库数据 API

平台级、跨应用共享；按模型名操作：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__data/:model` | 行列表 `{ rows: Row[] }` |
| GET | `/__data/:model/:id` | 单行 `{ row: Row }`，不存在 404 |
| POST | `/__data/:model` | 新增行，body 为字段对象，返回 `{ row }`（按模型字段校验/填默认值） |
| PATCH | `/__data/:model/:id` | 局部更新，返回 `{ row }` |
| DELETE | `/__data/:model/:id` | 删除行，返回 `{ ok: true }` |

### 平台/后台内部 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__platform/data?type=` | 数据中心记录列表（可按类型过滤） |
| POST | `/__platform/data` | 保存记录（有 `id` 更新，无 `id` 创建；`app` 修改 `appKey` 时级联归属；`app` 不可删除） |
| DELETE | `/__platform/data/:id` | 删除记录（`app` 返回 400；删除模型时同时删除其数据表） |
| POST | `/__platform/run` | 后台按需测试：`{ file, handler, ctx }` 运行共享模块指定函数，或 `{ recordId, ctx }` 运行接口/定时任务记录代码；返回 `{ ok, result 或 error, durationMs }` |
| GET | `/__platform/crons` | 定时任务配置与最近手动运行状态（不自动调度） |
| POST | `/__platform/crons/:id/run` | 立即运行定时任务（单次） |
| GET | `/__platform/db/:model/rows` | 后台数据库管理：模型与行数据 |
| POST | `/__platform/db/:model/rows` | 后台数据库管理：新增/更新行 |
| DELETE | `/__platform/db/:model/rows/:id` | 后台数据库管理：删除行 |
| GET | `/__platform/preview/:appKey/__bootstrap` | 预览渲染器启动数据（该应用页面 + 全部共享代码，已编译） |
| ALL | `/__platform/preview/:appKey/*` | 预览接口：按应用内 `method + path` 匹配并执行接口代码，仅供预览使用 |
| GET | `/__preview/:appKey`、`/__preview/:appKey/*` | 预览渲染器页面（客户端构建产物） |
| GET | `/` | 302 重定向到 `/admin/apps` |

## 开发

```bash
npm run typecheck   # 运行时、预览渲染器、后台类型检查
npm run build       # 构建 client（预览渲染器）与 admin 到各自 dist/
npm start           # 启动配置中心
```

说明：

- 修改 `packages/client` 或 `packages/admin` 源码后需要重新构建并刷新浏览器；修改配置数据（页面、共享代码、接口、定时任务）不需要重启，预览/配置接口即时生效。
- 平台按本地开发工具设计：默认只监听 `127.0.0.1`，没有鉴权；代码在运行时进程内通过 `new Function` 执行（后台测试与预览接口），不是安全沙箱。
