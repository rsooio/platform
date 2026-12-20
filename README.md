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
    src/modules.ts   后端模块系统（共享代码文件池 + 记录代码内联执行；TypeScript 经 esbuild 转 CJS）
    src/cron.ts      定时调度（node-cron）与任务状态
    src/compile.ts   esbuild 将前端 TSX/JSX（TS 或 JS）编译为 CJS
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
| `page` | 自动派生为 `route` | `{ route, title }` | React 页面组件（ESM + TSX/JSX） |
| `module` | 共享代码文件路径（如 `lib/todos.ts`、`components/Badge.tsx`） | `{}` | ESM 写法（TS / TSX / JS / JSX），底层按 CJS 模块加载 |
| `endpoint` | 自动派生为 `METHOD path` | `{ method, path }` | ESM 写法，默认导出或 `main` 导出处理函数 |
| `cron` | 自动派生为 `schedule` | `{ schedule, enabled }` | ESM 写法，默认导出或 `main` 导出处理函数 |
| `model` | 模型名（如 `todos`） | `{ fields: [{ name, type, label?, required?, default? }] }` | — |

- **共享代码文件空间**：只有 `module` 记录是文件，`name` 是文件路径（全局唯一）。路径以 `.js`、`.jsx`、`.ts` 或 `.tsx` 结尾，每段只含字母、数字、`_`、`.`、`-`，不能有 `.`/`..` 段；`db.*` 与 `db/index.*` 为保留名（对应虚拟模块 `db`）。
- **ESM 写法 + CJS 模块模型**：用户代码统一用 ESM 写法（`import ... from '...'`、`export default`、`export function`），运行时仍按 CJS 模块模型加载：esbuild 把代码转成 CJS（`format: 'cjs'`），模块系统用 `require` / `module.exports` 语义解析与缓存。`require(...)` 与 `module.exports` 仍可用。前端全部代码（`.ts/.tsx/.js/.jsx`）经 `tsx` loader 编译；后端共享代码 `.js` 走 `js` loader、`.jsx` 走 `jsx` loader、`.ts/.tsx` 剥离类型，接口/定时任务记录代码按 `ts` 编译。
- **TypeScript**：esbuild 只剥离类型、不做类型检查，可写类型标注、`interface`、泛型与 `import type`，逻辑与 JavaScript 相同。编辑器的类型提示、模块解析与语义检查由 Monaco TypeScript 服务提供（见下文“类型与模块解析”）。
- 种子示例：共享代码 `lib/validate.ts`、`lib/todos.ts`、`components/Badge.tsx`；页面、接口与定时任务的代码中带有 TypeScript 类型标注。
- **页面、接口、定时任务不是文件**，没有文件路径，也不出现在文件空间里；它们的 `name` 在保存时由 `config` 自动派生（分别等于 `route`、`METHOD path`、`schedule`），仅用于展示和日志。
- 页面 `config.route` 唯一，不能使用 `/admin`、`/__*`、`/assets` 等保留路径。
- 接口 `method + path` 唯一；`path` 支持 `:param`（如 `/api/todos/:id`）。没有 `handler` 字段，处理函数为代码的默认导出（`export default`）或 `main` 导出（`export async function main`）。
- 定时任务 `schedule` 使用 node-cron 语法（5 段，或 6 段且第一段为秒）；允许多个任务使用相同的表达式；`enabled: false` 时停止调度。没有 `handler` 字段。
- 模型名只能包含字母、数字、下划线且不以数字开头；字段类型 `string / text / number / boolean / date / json`，`id / createdAt / updatedAt` 为保留字段。模型数据行单独保存在 `data/db.json`，行结构为 `{ id, ...字段, createdAt, updatedAt }`。

### 运行环境的模块池

- **前端**（浏览器 loader）：共享代码 `module` 文件 + 页面代码（以 `page:<id>` 为入口）。页面与共享代码都可以 `import` / `require` 共享代码；页面没有文件路径，导入从共享文件空间根路径开始解析（如 `import Badge from 'components/Badge'`）；共享代码文件之间可以相对自身路径导入（如 `lib/todos.ts` 里 `import { requireText } from './validate'`）。省略扩展名时依次尝试 `.tsx`、`.ts`、`.jsx`、`.js` 以及各自的 `/index.*`。
- **后端**（Node loader）：共享代码 `module` 文件池 + 接口/定时任务记录的内联代码。接口/定时任务代码导入共享代码时从根路径解析（如 `import { create } from 'lib/todos'`，`./lib/todos` 同样从根解析）；共享代码文件之间可以相对路径导入。省略扩展名时依次尝试 `.ts`、`.tsx`、`.js`、`.jsx` 以及各自的 `/index.*`。不能加载 Node 内置模块或 npm 包；额外提供虚拟模块 `db`。
- 约定前端共享代码用 `.tsx` / `.jsx`（React 组件、hooks、工具），后端共享代码用 `.ts` / `.js`（模块）；同一份 `module` 文件经 esbuild 编译后随 bootstrap 下发，也进入后端模块池，由用户按目录和扩展名分离前后端用途。

## 客户端代码（页面与共享代码）

页面（`page`）和共享代码（`module`）用 ESM + TSX/JSX 编写，经 esbuild（`tsx` loader）转成 CJS 下发，浏览器端 `loader.ts` 用 `new Function` 执行；TypeScript 类型只被剥离，不做类型检查。可以 `import`（也兼容 `require`）：

- `react`（React 18，hooks 等，支持默认导入 `import React` 与命名导入）
- `react-router-dom`（`Link`、`useNavigate`、`useParams`、`useSearchParams` 等）
- `runtime`：`{ api, h, React }`。`api<T>(path, { method, query, body, headers })` 封装 `fetch`，解析 JSON，非 2xx 抛出带 `status` 的 `Error`
- 共享代码文件：`import Badge from 'components/Badge'`、`import { api } from 'runtime'` 等，省略扩展名时按 `.tsx`、`.ts`、`.jsx`、`.js` 顺序解析
- 页面默认导出 React 组件：`export default 函数组件`

示例（页面 `about`，路由 `/about/:name`，TSX）：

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

共享代码 `components/Badge.tsx`：

```tsx
export default function Badge({ children }: { children?: any }) {
  return <span className="badge">{children}</span>;
}
```

页面里的状态也可以带类型，例如 `const [count, setCount] = useState<number>(0);`、`const [items, setItems] = useState<any[]>([]);`。

客户端自带基础样式（`.page`、`.hero`、`.btn`、`.input`、`.toolbar`、`.list`、`.list-item`、`.badge`、`.card`、`.muted`、`.error` 等，见 `packages/client/src/styles.css`）。编译或加载失败会在页面上显示错误信息（页面加载失败 / 页面渲染出错）。

## 共享代码与接口/定时任务

### 共享代码（`module`）

共享代码用 ESM 写法，按文件路径组织，可导出多个成员；所有代码（包括 `.js`）都会先经 esbuild 编译为 CJS 再按 CJS 模块模型加载：

```ts
// lib/todos.ts
import db from 'db';
import { requireText } from './validate';   // 相对共享文件路径

const todos = db.model('todos');

export function list() {
  return todos.list();
}

export function create(input: any) {
  todos.create({ text: requireText(input && input.text, '待办内容'), done: false });
  return todos.list();
}
```

- 不能加载 Node 内置模块或 npm 包；可使用虚拟模块 `db`（`import db from 'db'` 或 `import { model, models } from 'db'`）。
- 每次接口调用、定时任务执行或手动运行都创建新的模块会话（同一会话内共享模块缓存；循环依赖按 CJS 语义返回部分导出），保存代码后立即生效。

### 接口（`endpoint`）与定时任务（`cron`）

接口与定时任务的代码就是各自记录里的 `code`，没有单独的函数名字段；代码按 TypeScript 编译，用 ESM 写法导出一个处理函数：`export default (ctx: EndpointContext) => ...` 或 `export async function main(ctx: EndpointContext) { ... }`（定时任务用 `CronContext`）。`ctx` 的内置类型为 `EndpointContext` / `CronContext`（全局可用，也可 `import type { EndpointContext } from 'platform'`）：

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
- 定时任务：`trigger ('cron' | 'manual'), job { id, name, schedule }, db, log(...)`

返回值序列化为 JSON；返回 `undefined` 时响应 204；抛出的错误若带数字 `status` 属性则作为 HTTP 状态码，否则为 500。

- 接口：运行时按 `method + path` 匹配 endpoint 记录，加载该记录最新的 `code` 执行。没有命中的请求：`GET` 交给客户端 SPA 路由（最终可能显示 404 页面），其他方法返回 404 JSON。
- 定时任务：运行时监听数据中心变化，自动重建或停止 node-cron 任务；到点或手动触发时加载该记录最新的 `code` 执行。状态（最近运行时间、返回值、错误、耗时、运行中）保存在内存中，后台可查看并「立即运行」。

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
- **模块类型**：
  - `import db from 'db'`、`import { model, models } from 'db'`、`db.model(...)` 均有类型
  - `import { api } from 'runtime'`：`api<T>(path, options?): Promise<T>`
  - `import { useState } from 'react'`、`import { Link, useParams, useSearchParams } from 'react-router-dom'` 等常用 API 有基础类型声明
  - `require`、`module.exports` 也保留宽松声明以兼容 CJS 写法
- **共享模块导入类型**：共享代码文件被注册为 Monaco 的虚拟文件（`file:///platform/<共享文件路径>`），TS 服务以 `file:///platform` 为 baseUrl 解析模块：
  - 相对导入：`import { requireText } from './validate'`、`import Badge from '../components/Badge'`
  - 根路径导入：`import { create } from 'lib/todos'`、`import Badge from 'components/Badge'`
  - 支持类型提示、定义跳转与导出推断（包括 `.js` / `.jsx` 共享文件），保存共享代码后类型信息随即更新
- 编辑器模型路径：页面位于 `file:///platform/__views__/page-<id>.tsx`，接口/定时任务位于 `__views__/endpoint-<id>.ts` 与 `__views__/cron-<id>.ts`；共享代码编辑时的模型放在共享文件同目录的 `__editing__-*` 文件，共享文件本身由类型库提供（已保存版本），避免同 URI 冲突。
- 语义检查下，种子代码与新建模板（页面、接口、定时任务、共享 `.ts`/`.tsx`/`.js`/`.jsx`）均无错误标记。
- **转到定义（代码跳转）**：在编辑器中 `Ctrl/Cmd + 单击` 或 `F12`：
  - 共享模块中的符号（如接口里的 `create`、页面里的 `Badge`）→ 跳转到 `/admin/code/<共享文件路径>?line=..&column=..`，打开对应共享文件并定位到定义；
  - 平台内置类型（`EndpointContext`、`CronContext`、`db` 的类型等）→ 跳转到 `/admin/types?line=..` 并高亮对应类型声明行；
  - 当前文件内的定义由 Monaco 直接在编辑器内跳转。

## 管理后台

顶栏导航，全部浅色主题（Monaco 使用 `vs` 主题）。后台使用 URL 路由（`BrowserRouter`，basename `/admin`），支持刷新、直达链接与浏览器前进/后退：

| 路径 | 内容 |
| --- | --- |
| `/admin`（重定向到 `/admin/pages`） | 页面列表 |
| `/admin/pages`、`/admin/pages/:id` | 页面视图与选中记录 |
| `/admin/endpoints`、`/admin/endpoints/:id` | 接口视图与选中记录 |
| `/admin/crons`、`/admin/crons/:id` | 定时任务视图与选中记录 |
| `/admin/code`、`/admin/code/<共享文件路径>` | 共享代码编辑器与当前文件（可带 `?line=&column=`） |
| `/admin/database`、`/admin/database/:model` | 数据库与当前模型（`?tab=schema` 打开模型定义） |
| `/admin/types` | 平台类型声明（可带 `?line=` 定位） |

- **页面 / 接口 / 定时任务**：左侧列表（页面显示路由与标题，接口显示 `方法 路径`，定时任务显示 Cron 表达式）；点击后右侧直接是 Monaco 代码编辑器（TypeScript / TSX 高亮，带平台类型与模块解析）。顶部操作：
  - 「新建」弹窗填写元数据，创建后带默认代码模板并进入编辑；
  - 「元数据」弹窗修改配置（页面：路由、标题；接口：方法、路径；定时任务：Cron 表达式、启用），保存时同时保存当前编辑器里的代码；
  - 「保存」（Ctrl+S）保存代码、「删除」；
  - 页面有「预览」（先保存再打开对应路由）；接口底部有 `ctx` JSON 测试调用；定时任务底部显示调度状态并可「立即运行」。
- **代码**：共享代码专用编辑器，Monaco 按扩展名切换 TypeScript / JavaScript 高亮与语义检查。左侧为 `module` 文件的文件树（前端组件 `.tsx`/`.jsx`、后端模块 `.ts`/`.js`），页面、接口、定时任务不出现在这里。新建时输入路径（未写扩展名自动补 `.ts`；写 `.tsx`/`.jsx` 生成 ESM 组件模板，`.ts`/`.js` 生成 ESM 模块模板）；`.ts`/`.js` 共享模块可在底部指定函数名和 `ctx` JSON 运行，`.tsx`/`.jsx` 不显示运行区。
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
