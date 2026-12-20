# Platform

配置中心平台：管理**应用**（接口、定时任务、数据库、0 至多个前端应用）、**平台级共享代码**；按 `appKey` 对外提供完整配置包与数据 API；后台内提供页面预览与按需测试。**应用运行不在本平台内**（不对外提供应用页面、不执行对外接口、不自动调度定时任务）。

## 快速开始

要求 Node.js ≥ 24（直接运行 TypeScript）与 npm。

```bash
npm install
npm run build   # 构建管理后台与预览渲染器
npm start       # 启动配置中心
```

- 管理后台：http://127.0.0.1:3000/admin （`/` 重定向到 `/admin`）
- 首次启动写入种子数据：应用 `demo`（接口、定时任务、数据库 `todos`），其下前端应用 `web`（3 个页面），平台级共享代码。数据保存在 `data/store.json` 与 `data/db.json`。
- 旧数据（区分前后端应用的版本）启动时自动迁移：前端应用合并为对应应用下的前端应用（页面随之迁移），后端应用成为统一应用。

## 目录结构

```
packages/
  runtime/   配置中心运行时（TypeScript，由 Node 直接运行）
    src/store.ts     数据中心：记录 CRUD、校验、持久化（app / frontend / page / module / endpoint / cron / model）
    src/db.ts        共享数据库：按应用分表的数据 CRUD、类型校验、持久化
    src/modules.ts   代码执行（共享代码文件池 + 记录代码内联执行；应用上下文、db、fetch 桥）
    src/cron.ts      定时任务状态与后台单次执行（不做自动调度）
    src/compile.ts   esbuild 将前端 TSX/JSX（TS 或 JS）编译为 CJS
    src/server.ts    Hono：数据中心 API、配置获取、数据 API、预览 API、后台按需测试、后台静态托管
    src/seed.ts      种子数据与旧数据迁移
    src/main.ts      启动入口
  client/   预览渲染器（Vite + React 18 + react-router-dom）
    src/main.tsx     解析 /__preview/<appKey>/<frontendKey>/...，加载预览 bootstrap，安装 fetch 应用地址桥
    src/loader.ts    浏览器端 CJS 加载器（共享代码文件池 + 页面入口）
    src/app.tsx      按页面配置生成 React Router 路由表（basename = /__preview/<appKey>/<frontendKey>）
  admin/    管理后台（Vite + React + Tailwind CSS + Monaco + lucide-react + react-router-dom）
```

## 平台边界

- **配置中心（本平台）**：应用与资源（接口、定时任务、数据库模型/数据）、应用下的前端应用（页面）、平台级共享代码、后台按需测试（接口测试、共享代码运行、立即运行定时任务）、后台内页面预览、对外配置获取 API、数据 API。
- **不在本平台**：应用的对外页面托管、对外接口分发、定时任务自动调度。外部运行时通过 `GET /__platform/config/:appKey` 获取完整配置包，通过 `/__data/:appKey/:model` 读写数据库。
- **预览**：后台内以 iframe 面板渲染某个前端应用的页面（`/__preview/<appKey>/<frontendKey>/<route>`）。页面里的 `fetch('http(s)://<appKey>/...')` 在预览中被拦截并改写到 `/__platform/preview/<当前所属应用>/__fetch/<目标应用>/...`，由平台校验应用依赖后执行目标应用的接口，仅用于预览，不对外提供服务。
- **按需测试**：接口「运行」、定时任务「立即运行」、共享代码「运行」都在后台按需执行一次；定时任务只保存配置，不自动触发。

## 应用与前端应用

**应用（`app`）是统一的**，不再区分前后端应用：

- 每个应用有接口（`endpoint`）、定时任务（`cron`）、数据库（`model` + 数据行）；可以有 0 个至多个**前端应用**（`frontend` 记录），每个前端应用包含自己的页面（`page`）。
- `app` 记录：`name` = 应用标识 `appKey`（字母、数字、下划线、短横线，以字母或数字开头），`config: { title, dependencies }`。应用可新建、编辑 `appKey`/标题/依赖，**不可删除**；修改 `appKey` 时资源、前端应用归属与其他应用的依赖引用自动级联更新。
- `frontend` 记录：`name` = 前端应用标识（同一应用内唯一），`appKey` 所属应用，`config: { title }`。可新建、编辑标识/标题、删除；**删除前端应用会级联删除其下页面**；修改标识时其页面归属自动更新。
- **依赖**：`dependencies` 是其他应用 `appKey` 列表（统一应用，可任意依赖其他应用；不可依赖自己、不能成环）。依赖决定代码里 `fetch('http(s)://<目标appKey>/...')` 能访问哪些应用的接口（自身应用始终允许）。
- 平台级共享代码 `module` 不归属应用，所有应用/前端应用可 `import`，跨应用复用。
- 种子：应用 `demo`，前端应用 `web`（属于 `demo`），`demo` 的接口/定时任务/数据库。

## 数据模型

所有记录结构统一为 `{ id, type, name, config, code, createdAt, updatedAt }`，归属记录另有 `appKey`（页面另有 `frontend`）。

| type | name | config | code | 归属 |
| --- | --- | --- | --- | --- |
| `app` | 应用标识 `appKey` | `{ title, dependencies: string[] }` | — | 平台 |
| `frontend` | 前端应用标识（应用内唯一） | `{ title }` | — | 应用 |
| `page` | 自动派生为 `route`（同一前端应用内唯一） | `{ route, title }` | React 页面组件（TSX/JSX） | 应用 + 前端应用 |
| `endpoint` | 自动派生为 `METHOD path`（应用内唯一） | `{ method, path }` | 导出处理函数 | 应用 |
| `cron` | 自动派生为 `schedule` | `{ schedule, enabled }` | 导出处理函数 | 应用 |
| `model` | 模型名（应用内唯一） | `{ fields: [{ name, type, label?, required?, default? }] }` | — | 应用（数据库） |
| `module` | 共享代码文件路径（全局唯一，如 `lib/todos.ts`、`components/Badge.tsx`） | `{}` | 共享代码（TS/TSX/JS/JSX） | 平台共享 |

- 页面 `route` 在同一应用 + 同一前端应用内唯一，不能使用 `/admin`、`/__*`、`/assets` 等保留路径。
- 接口 `method + path` 应用内唯一；`path` 支持 `:param`。定时任务 `schedule` 使用 node-cron 语法（配置校验用，不自动调度），允许重复。
- 模型与数据行归属应用，模型名在应用内唯一，不同应用可有同名模型。行结构 `{ id, ...字段, createdAt, updatedAt }`，保存在 `data/db.json`（按 `appKey → model → rows` 存储）。字段类型 `string / text / number / boolean / date / json`，`id / createdAt / updatedAt` 为保留字段。
- 共享代码 `module` 路径以 `.js`、`.jsx`、`.ts` 或 `.tsx` 结尾，每段只含字母、数字、`_`、`.`、`-`，不能有 `.`/`..` 段；`db.*` 与 `db/index.*` 为保留名。

## 代码写法和运行规则

### ESM 写法 + CJS 模块模型

用户代码统一用 ESM 写法（`import ... from`、`export default`、`export function`），运行时仍按 CJS 模块模型加载：esbuild 把代码转成 CJS（`format: 'cjs'`），模块系统用 `require` / `module.exports` 语义解析与缓存；`require(...)` 与 `module.exports` 仍可用。esbuild 只剥离类型、不做类型检查，可写类型标注、`interface`、泛型与 `import type`。

- 前端（预览渲染器）：页面与共享代码经 `tsx` loader 编译成 CJS 下发，浏览器端 loader 执行。
- 后端（后台按需测试 / 预览接口执行）：共享代码 `.js` 走 `js` loader、`.jsx` 走 `jsx` loader、`.ts/.tsx` 剥离类型；接口/定时任务记录代码按 `ts` 编译。
- 共享代码文件池平台级共用；页面与接口/定时任务导入共享代码时从共享文件空间根路径解析（`import Badge from 'components/Badge'`、`import { create } from 'lib/todos'`）；共享代码文件之间可以相对路径导入（`import { requireText } from './validate'`）。省略扩展名时前端依次尝试 `.tsx`、`.ts`、`.jsx`、`.js` 及 `/index.*`，后端依次尝试 `.ts`、`.tsx`、`.js`、`.jsx` 及 `/index.*`。
- 不能加载 Node 内置模块或 npm 包；额外提供虚拟模块 `db`（需应用上下文）。

### 页面（`page`，属于前端应用）

页面默认导出 React 组件。可用：

- `react`（React 18，hooks 等，支持默认导入 `import React` 与命名导入）
- `react-router-dom`（`Link`、`useNavigate`、`useParams`、`useSearchParams` 等）
- 共享代码：`import Badge from 'components/Badge'` 等
- **直接使用标准 `fetch`**（不提供 `api()` 封装）。访问应用接口使用应用地址：

```ts
const res = await fetch('http://<目标appKey>/api/todos');
const data = await res.json();
```

  - `http(s)://<appKey>/...` 是应用寻址约定（`<appKey>` 即应用标识）。页面属于哪个应用，就默认允许访问该应用自身和它 `dependencies` 中的应用。
  - 后台预览中由预览渲染器拦截 `fetch`，改写到 `/__platform/preview/<所属应用>/__fetch/<目标appKey>/...`；平台校验依赖，未依赖返回 403（JSON `{ error }`）。
  - 带点号的 host（如外部 URL）按原样请求，不经过应用解析。

示例（种子页面 `/todos` 节选，属于应用 `demo` 的前端应用 `web`）：

```tsx
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

interface TodoItem { id: string; text: string; done: boolean; }
interface TodoResponse { items: TodoItem[]; }

async function request(url: string, init?: any): Promise<TodoResponse> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data as TodoResponse;
}

export default function Todos() {
  const [items, setItems] = useState<TodoItem[]>([]);
  useEffect(() => {
    request('http://demo/api/todos').then((data) => setItems(data.items));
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
}
```

客户端自带基础样式（`.page`、`.hero`、`.btn`、`.input`、`.toolbar`、`.list`、`.list-item`、`.badge`、`.card`、`.muted`、`.error` 等，见 `packages/client/src/styles.css`）。编译或加载失败会在预览中显示错误信息。

### 共享代码（`module`，平台级）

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

`require('db')` / `import db from 'db'` 读取**当前执行上下文所属应用**的数据模型：接口/定时任务执行时上下文是其所属应用；后台代码视图运行共享模块时可在运行面板选择应用作为上下文（不选择时使用 `db` 会报「缺少应用上下文」）。

### 接口（`endpoint`）与定时任务（`cron`，属于应用）

接口与定时任务的代码就是各自记录里的 `code`，没有单独的函数名字段；代码按 TypeScript 编译，用 ESM 写法导出一个处理函数：`export default (ctx: EndpointContext) => ...` 或 `export async function main(ctx: EndpointContext) { ... }`（定时任务用 `CronContext`）。

```ts
// 接口：GET /api/hello（属于 demo）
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
// 跨应用调用（需在应用依赖里加入 other-app）：平台执行环境提供 fetch 桥
export default async (ctx: EndpointContext) => {
  const res = await fetch('http://other-app/api/profile');
  if (!res.ok) throw Object.assign(new Error('上游接口失败'), { status: 502 });
  return { data: await res.json() };
};
```

```ts
// 定时任务：*/30 * * * *（属于 demo）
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

- **接口**：本平台不对外分发接口请求。只有在「后台接口测试」或「预览时页面 `fetch`」时，才按 `appKey` + `method + path` 匹配目标应用的接口记录并执行。
- **跨应用访问**：代码只能通过 `fetch('http(s)://<目标appKey>/...')` 调用自身或依赖应用的接口（进而访问其数据），不提供直接调用其他应用 `db` 的方案；平台执行环境会校验当前应用是否依赖目标应用。外部运行时应按相同约定解析 `<appKey>` 主机。
- **定时任务**：本平台不自动调度。`schedule` 与 `enabled` 是给外部运行时的配置；后台「立即运行」按需执行一次并记录最近运行状态。

### 数据库 API

```ts
import db from 'db';               // 模块内；ctx.db 等价；也可 import { model, models } from 'db'
const todos = db.model('todos');   // 当前应用的模型（不存在时抛错，返回 Collection<Row>）
todos.list();                      // -> 行数组
todos.get(id);                     // -> 行 | null
todos.create({ text: 'x' });       // 按模型字段校验、填默认值，返回新行
todos.update(id, { done: true });  // 局部更新，返回新行
todos.remove(id);                  // -> boolean
todos.count();                     // -> number
db.models();                       // -> 当前应用的模型名数组
```

保存时按模型字段校验类型与 `required`（`required` 字符串字段的空字符串视为未填）；未在模型中定义的字段会被忽略；模型字段为空数组时接受任意字段。`create` 时 `required` 字段缺失会抛错，非必填字段使用 `default`。不同应用的模型互相隔离，只能通过接口跨应用访问。

## 类型与模块解析

后台的 Monaco 编辑器启用了 TypeScript 语义检查，并由平台注入类型环境：

- **全局类型**（无需导入即可使用，也可 `import type { ... } from 'platform'`）：
  - `EndpointContext`：接口 `ctx`（`method, path, params, query, body, headers, db, log`）
  - `CronContext`：定时任务 `ctx`（`trigger, job { id, name, schedule }, db, log`）
  - `Db`、`Collection<T>`、`Row`：数据库 API 类型。`db.model('todos')` 返回 `Collection<Row>`；`db.model<MyRow>('todos')` 可指定行类型（`MyRow` 需继承 `Row`）
  - `fetch(url, init?)`：声明为返回 `FetchResponse`（`{ ok, status, json(), text() }`），用于页面与后端代码的标准 fetch 调用
- **模块类型**：`import db from 'db'`、`import { model, models } from 'db'`、`import { useState } from 'react'`、`import { Link, useParams, useSearchParams } from 'react-router-dom'` 都有基础类型声明；`runtime` 模块仅保留 `h`、`React`；`require`、`module.exports` 保留宽松声明以兼容 CJS 写法。
- **共享模块导入类型**：共享代码文件注册为 Monaco 虚拟文件（`file:///platform/<共享文件路径>`），以 `file:///platform` 为 baseUrl 解析模块；相对导入（`./validate`、`../components/Badge`）与根路径导入（`lib/todos`、`components/Badge`）都支持类型提示、定义跳转与导出推断，保存共享代码后类型信息更新。
- 编辑器模型路径：页面位于 `file:///platform/__views__/page-<id>.tsx`，接口/定时任务位于 `__views__/endpoint-<id>.ts` 与 `__views__/cron-<id>.ts`；共享代码编辑时的模型放在共享文件同目录的 `__editing__-*` 文件，共享文件本身由类型库提供（已保存版本），避免同 URI 冲突。
- 语义检查下，种子代码与新建模板（页面、接口、定时任务、共享 `.ts`/`.tsx`/`.js`/`.jsx`）均无错误标记。
- **转到定义（代码跳转）**：在编辑器中 `Ctrl/Cmd + 单击` 或 `F12`：
  - 共享模块中的符号（如接口里的 `create`、页面里的 `Badge`）→ 跳转到 `/admin/code/<共享文件路径>?line=..&column=..`，打开对应共享文件并定位到定义；
  - 平台内置类型（`EndpointContext`、`CronContext`、`db` 的类型等）→ 跳转到 `/admin/types?line=..` 并高亮对应类型声明行；
  - 当前文件内的定义由 Monaco 直接在编辑器内跳转。

## 管理后台

顶栏左上角是 SaaS 风格的应用切换器，全部浅色主题（Monaco 使用 `vs` 主题）。后台使用 URL 路由（`BrowserRouter`，basename `/admin`），支持刷新、直达链接与浏览器前进/后退：

- **顶栏布局**：左上角为应用切换器（显示首字母图标 + 标题 + 下拉箭头；点击弹出面板：应用列表、新建应用、编辑当前应用）；其后是应用内导航「接口」「定时任务」「数据库」，再往右**平铺**当前应用的所有前端应用（每个前端应用一个标签页，名称取标题或标识，当前项高亮）；标签末尾是一个 `+` 按钮（新建前端应用，弹窗填写标识与标题）；最右侧是平台级「代码」入口。没有刷新按钮。
- **没有独立的应用列表页与前端应用列表页**：`/admin` 自动进入上次选择的应用（localStorage）或首个应用的接口视图；没有应用时显示「暂无应用」，通过左上角新建；没有前端应用时数据库右侧只有 `+` 按钮。
- **应用新建/编辑弹窗**：appKey、标题、依赖的应用（多选 checkbox，可选其他应用）。保存校验：依赖存在、不能依赖自己、不能成环。新建后进入新应用的接口视图；编辑 `appKey` 后当前 URL 自动更新为新 key。
- **前端应用（平铺标签）**：点击标签进入该前端应用的页面管理（`/apps/:appKey/frontends/:frontendKey/pages`）；**编辑前端应用放在页面管理视图内**：「页面」标题右侧的铅笔按钮打开编辑弹窗（修改标识/标题、保存/删除）；`+` 新建前端应用并直接进入其页面管理；删除前端应用会级联删除其页面；前端应用标识改名时页面归属与当前页面 URL 级联更新。
- **页面管理**：列表只显示当前前端应用的页面；新建/元数据弹窗、Monaco 编辑、保存（Ctrl+S）、删除、预览（先保存再以 iframe 面板加载 `/__preview/<appKey>/<frontendKey><route>`，可刷新/关闭）；预览时页面 `fetch` 由平台按所属应用依赖解析执行。
- **接口 / 定时任务**：应用级列表与编辑；接口底部填写 `ctx` JSON 运行测试；定时任务底部显示状态并可「立即运行」（无自动调度）。
- **数据库（应用内「数据库」）**：模型列表仅显示当前应用的模型；新建模型归属当前应用；「数据」页表格支持搜索、新增/编辑/删除记录，顶部有记录数、字段数、今日新增与最近 7 天新增柱状图；「模型定义」页用 Monaco 编辑字段数组 JSON。
- **代码**：共享代码专用编辑器，只展示和编辑 `module` 文件（按路径成树；`.tsx`/`.jsx` 前端组件、`.ts`/`.js` 模块），平台级、跨应用复用。新建输入路径（未写扩展名自动补 `.ts`；`.tsx`/`.jsx` 生成 ESM 组件模板，`.ts`/`.js` 生成 ESM 模块模板）；`.ts`/`.js` 可指定应用上下文（用于 `db`/`fetch`）、函数名和 `ctx` JSON 运行，`.tsx`/`.jsx` 不显示运行区。

| 路径 | 内容 |
| --- | --- |
| `/admin` | 重定向到上次/首个应用的接口视图（`/apps/:appKey/endpoints`） |
| `/admin/apps/:appKey/frontends/:frontendKey/pages`、`.../pages/:id` | 当前前端应用的页面视图与选中记录（前端应用通过顶栏切换器选择/新建） |
| `/admin/apps/:appKey/endpoints`、`.../endpoints/:id` | 应用的接口视图与选中记录 |
| `/admin/apps/:appKey/crons`、`.../crons/:id` | 应用的定时任务视图与选中记录 |
| `/admin/apps/:appKey/database`、`.../database/:model` | 应用的数据库（`?tab=schema` 打开模型定义） |
| `/admin/code`、`/admin/code/<共享文件路径>` | 平台级共享代码编辑器（可带 `?line=&column=`） |
| `/admin/types` | 平台类型声明（可带 `?line=` 定位） |

## 对外接口

### 配置获取（供外部运行时）

`GET /__platform/config/:appKey` 返回该应用的完整配置包：

```json
{
  "app": { "key": "demo", "title": "示例应用", "dependencies": [] },
  "frontends": [
    {
      "key": "web",
      "name": "web",
      "title": "示例前端",
      "pages": [{ "id": "...", "name": "/", "config": { "route": "/", "title": "首页" }, "code": "...", "compiled": "..." }]
    }
  ],
  "endpoints": [{ "id": "...", "name": "GET /api/hello", "config": { "method": "GET", "path": "/api/hello" }, "code": "...", "compiled": "..." }],
  "crons": [],
  "models": [{ "id": "...", "name": "todos", "config": { "fields": [] } }],
  "modules": [{ "name": "components/Badge.tsx", "code": "...", "compiled": "..." }],
  "dependencies": [
    {
      "app": { "key": "other-app", "title": "其他应用", "dependencies": [] },
      "endpoints": [],
      "crons": [],
      "models": []
    }
  ]
}
```

- 顶层资源为应用自身范围：`frontends`（每个前端应用含其 `pages`）、`endpoints`、`crons`、`models`。
- `modules` 为全部平台级共享代码（含 `code` 源码与 esbuild 编译后的 `compiled` CJS）。
- `dependencies` 为递归展开的依赖应用配置（各自 `app` 元数据、`endpoints`、`crons`、`models`），同一依赖只出现一次。
- 应用不存在返回 404。

### 共享数据库数据 API

按应用 + 模型操作：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__data/:appKey/:model` | 行列表 `{ rows: Row[] }` |
| GET | `/__data/:appKey/:model/:id` | 单行 `{ row: Row }`，不存在 404 |
| POST | `/__data/:appKey/:model` | 新增行，body 为字段对象，返回 `{ row }` |
| PATCH | `/__data/:appKey/:model/:id` | 局部更新，返回 `{ row }` |
| DELETE | `/__data/:appKey/:model/:id` | 删除行，返回 `{ ok: true }` |

### 平台/后台内部 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__platform/data?type=` | 数据中心记录列表（可按类型过滤） |
| POST | `/__platform/data` | 保存记录（有 `id` 更新，无 `id` 创建；应用/前端应用/页面归属与依赖规则校验、`appKey`/前端标识改名级联；应用不可删除） |
| DELETE | `/__platform/data/:id` | 删除记录（`app` 返回 400；删除前端应用级联删除其页面；删除模型时同时删除其数据表） |
| POST | `/__platform/run` | 后台按需测试：`{ file, handler, ctx, appKey? }` 运行共享模块指定函数（`appKey` 为可选应用上下文），或 `{ recordId, ctx }` 运行接口/定时任务记录代码；返回 `{ ok, result 或 error, durationMs }` |
| GET | `/__platform/crons` | 定时任务配置与最近手动运行状态（不自动调度） |
| POST | `/__platform/crons/:id/run` | 立即运行定时任务（单次，带所属应用上下文） |
| GET | `/__platform/db/:appKey/:model/rows` | 后台数据库管理：模型与行数据 |
| POST | `/__platform/db/:appKey/:model/rows` | 后台数据库管理：新增/更新行 |
| DELETE | `/__platform/db/:appKey/:model/rows/:id` | 后台数据库管理：删除行 |
| GET | `/__platform/preview/:appKey/:frontendKey/__bootstrap` | 预览渲染器启动数据（该前端应用的页面 + 全部共享代码，已编译） |
| ALL | `/__platform/preview/:appKey/__fetch/:targetAppKey/*` | 预览 `fetch` 桥：校验 `:appKey`（页面所属应用）是否依赖 `:targetAppKey`，按 `:targetAppKey` 的接口 `method + path` 执行（自身应用始终允许；仅预览使用） |
| GET | `/__preview/:appKey/:frontendKey`、`/__preview/:appKey/:frontendKey/*` | 预览渲染器页面（客户端构建产物） |
| GET | `/` | 302 重定向到 `/admin` |

### 应用地址约定（`http(s)://<appKey>/...`）

- 页面与后端代码访问接口时统一写 `fetch('http://<appKey>/api/...')`（`<appKey>` 为目标应用标识）。
- 平台内（后台预览与按需测试）：由 `fetch` 桥拦截，只允许访问自身应用或 `dependencies` 中的应用；未依赖返回 403 或抛出错误；其余带点号 host 的外部 URL 按原样请求。
- 外部运行时：把 `<appKey>` 解析为对应应用的实际服务地址，并按配置包里的依赖关系放行。

## 开发

```bash
npm run typecheck   # 运行时、预览渲染器、后台类型检查
npm run build       # 构建 client（预览渲染器）与 admin 到各自 dist/
npm start           # 启动配置中心
```

说明：

- 修改 `packages/client` 或 `packages/admin` 源码后需要重新构建并刷新浏览器；修改配置数据（页面、共享代码、接口、定时任务、数据库）不需要重启，预览/配置接口即时生效。
- 平台按本地开发工具设计：默认只监听 `127.0.0.1`，没有鉴权；代码在运行时进程内通过 `new Function` 执行（后台测试与预览接口），不是安全沙箱。
