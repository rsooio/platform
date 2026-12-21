# Platform

配置中心平台 + 静态前端包 + 独立后端运行时。在后台配置应用——接口、定时任务、数据库、前端页面、共享代码与动态脚本；配置按内容 hash 保存为不可变快照。平台自身由 `packages/runtime` 通用运行时自举：冷启动只读 `data/` 中的平台代码快照，源码保存在平台自己的代码记录中；管理后台不再预构建，由平台动态下发 ESM，通过 import map 从 CDN 加载前端依赖。前端预览仍是平台托管的静态包，浏览器启动时直接向平台拉取配置并在本地执行；后端运行时通过 WebSocket 连接平台，按快照拉取编译后的脚本并订阅变更，在本地执行接口与定时任务。

## 快速开始

要求 Node.js ≥ 24 与 npm。

```bash
npm install
npm run build            # 构建前端预览静态包 + 生成平台自身初始代码快照
npm start                # runtime 加载 platform 应用的 bootstrap，默认 http://127.0.0.1:3000
```

前端静态包和动态管理后台由平台直接托管，不需要前端运行时。接口调用与后台调试运行需要一个后端运行时：

```bash
PLATFORM_URL=http://127.0.0.1:3000 APP_KEY=demo npm run start:runtime   # 用 runtime 加载 runtime 应用 bootstrap，后端运行时 :4100
```

打开 http://127.0.0.1:3000/admin 。首次启动自带示例应用 `demo`：前端应用 `web`（3 个页面）、几个接口、定时任务、`todos` 数据库、共享代码，以及接口 / 定时任务 / 前端各自的 bootstrap。配置与快照对象存在 `data/`。

后端运行时环境变量：`PLATFORM_URL`、`APP_KEY`、`HOST`、`PORT`、`PUBLIC_URL`（可选）、`RUNTIME_ID`（可选）。

## 平台自举

- `packages/runtime` 是基础运行时包：提供 `NetworkRuntime`（基于 `vm.SourceTextModule` 与 `@jspm/generator`，支持 `import 'npm:xxx@x.y.z'` 从网络加载 npm ESM 模块，同时桥接 Node 内置模块与少量宿主模块）和通用 app 启动器。
- 平台本身也是应用：`data/store.json` 中有普通的 app 记录 `platform`，它有自己的 endpoint 记录（`/__platform/*`、`/__data/*` 等控制与数据接口）、frontend 记录 `admin` 和 14 个 page 记录（后台各路由页面）。平台服务端 / 管理后台源码是普通的共享 `module` 记录（路径前缀 `platform/`）。没有专门的 platform 记录类型或单独的平台清单。
- 平台服务端的控制接口不再硬编码路由：平台 server 在请求进入时按当前工作快照中 `platform` 应用的 endpoints 记录匹配并执行处理函数，向处理函数注入 `store / db / snapshots / hub / broadcastEvents / port` 等特权上下文。后台接口页可以像编辑普通应用一样编辑这些接口。
- 平台的快照构建逻辑（`packages/runtime/seed-src/server/snapshot.ts`）属于平台源码本身：它按各应用 `config.bootstrap` 把共享模块编译成应用级 bootstrap 对象，把页面 / 前端 bootstrap 编译进同一套 `data/objects/` 快照清单。保存任意记录触发重建后会更新 `data/bootstrap.json`（`{ appKey, root }`）。
- 每个应用可以通过 `app.config.bootstrap` 指定一个共享模块作为应用级 bootstrap；平台的 SnapshotService 会把它编译成 `manifest.apps[appKey].bootstrap` 的 ESM 对象。应用启动的本质就是运行这个 bootstrap。
- 冷启动入口 `packages/runtime/src/main.ts` 是通用 app 启动器：读取 `data/bootstrap.json` 中的 appKey 与根 hash，取 `manifest.apps[appKey].bootstrap` 对应的 ESM 对象，交给运行时执行并调用默认导出。默认加载 `platform` 应用（bootstrap 为 `platform/server/entry.ts`），`BOOTSTRAP_APP=runtime` 加载 runtime 应用（bootstrap 为 `runtime/server/main.ts`）。
- 原独立后端运行时的逻辑（模块注册表、快照会话、接口/定时任务执行、数据库同步 HTTP 客户端、WebSocket 连接平台的 HTTP 服务）已移入初始 seed 的 `runtime/server/*` 共享模块，作为普通 app `runtime` 的 bootstrap；`npm run start:runtime` 只是用 `packages/runtime` 加载这个 bootstrap。
- `npm run build` 通过平台自己的 Store / SnapshotService 把 `packages/runtime/seed-src` 写入初始 app / frontend / module / endpoint / page 记录并生成初始快照。之后在后台编辑 `platform` 应用的接口、页面或 `platform/...` 共享模块即可修改平台自身：页面 / 前端修改刷新即生效，server 修改重启生效。
- 管理后台不经过 Vite 构建，而是复用平台 frontend + page 模型：`/admin/runtime.js` 从快照包加载 `admin` frontend 的 bootstrap 和 page 组件，HTML 通过 import map 从 CDN 加载 react、react-dom、react-router-dom、lucide-react，Tailwind 由浏览器端脚本生成样式。编辑器为原生 textarea，不再加载 Monaco。
- 调试能力仍通过平台接口（`/__platform/exec`、运行时 WebSocket RPC 等）提供，独立的 debugger 包后续由应用启动代码按需接入。

## 使用方式

### 应用

一个应用有自己的接口、定时任务、数据库模型、前端应用和动态脚本（flag 与各入口的 bootstrap）。代码里用 `fetch('http://<appKey>/...')` 调用接口，`<appKey>` 是应用的标识。

在应用设置里选择依赖哪些其他应用。代码可以访问自身应用和所依赖应用的接口。

### 接口与定时任务

接口由请求方法和路径定义（路径支持 `:param`），定时任务由 node-cron 调度表达式定义，两者都写一个处理函数：

```ts
// GET /api/hello
export default async (ctx: EndpointContext) => {
  return { message: '你好，' + (ctx.query.name || 'World') };
};
```

接口 `ctx` 提供 `method / path / params / query / body / headers / db / log`，定时任务 `ctx` 为 `trigger / job / db / log`。返回值按 JSON 输出，返回 `undefined` 输出 204，抛出的错误带 `status` 属性时作为 HTTP 状态码。

后台「运行 / 立即运行」把调试请求转发给已连接的后端运行时执行；未连接后端运行时会报错。定时任务由后端运行时按调度自动执行。

### 前端应用与页面

每个应用下可以有多个前端应用，每个前端应用有若干页面。页面填写路由和标题，代码默认导出 React 组件，可用 `react`、`react-router-dom`、共享代码和标准 `fetch`：

```tsx
import { useEffect, useState } from 'react';

export default function Todos() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    fetch('http://demo/api/todos').then((r) => r.json()).then((d) => setItems(d.items));
  }, []);
  return <ul>{items.map((i) => <li key={i.id}>{i.text}</li>)}</ul>;
}
```

前端是静态包：后台「预览」直接在 iframe 打开平台托管的 `/__preview/<appKey>/<frontendKey><route>`，可填用户 / 租户作为 flag 求值上下文。浏览器向平台拉取配置包与快照、本地执行 flag 脚本选择快照、渲染页面并执行前端 bootstrap 脚本，不需要前端运行时进程。页面里访问 `http(s)://<appKey>/...` 的 `fetch` 会解析到该应用已连接的后端运行时，按其快照执行接口；未连接后端运行时返回 503。

### 数据库

在「数据库」里定义模型字段（`string / text / number / boolean / date / json`），在「数据」页增删改查。代码里通过虚拟模块 `db` 操作当前应用的模型：

```ts
import db from 'db';
const todos = db.model('todos');
todos.list(); todos.get(id); todos.create({ text: 'x' }); todos.update(id, { done: true }); todos.remove(id); todos.count();
```

写入按模型字段校验类型与必填，`id`、`createdAt`、`updatedAt` 自动维护。外部运行时通过平台 `/__data` 接口同步读写数据。

### 共享代码

后台「代码」页维护平台级文件池，按路径组织，任何应用和页面都可以引用：

```ts
import Badge from 'components/Badge';
import { create } from 'lib/todos';
```

共享文件之间可以用相对路径导入。接口和定时任务里，`db` 指向自己所属应用的数据。

### 快照与多版本

- 「快照」页可以手动创建快照：内容按 SHA-256 hash 存放在 `data/objects/`，快照不可变、可命名、可修改名称、可删除。
- 共享模块、页面、接口、定时任务、flag 与各类 bootstrap 都会编译为 CJS 并按内容 hash 存入对象存储；快照清单记录入口 hash 与依赖图（`graph[模块hash][require 路径] -> 目标 hash`）。
- 当前配置自动形成一个「工作快照」；用户创建快照只是把当前工作快照的根 hash 固定下来并命名。
- 运行时模块注册表以 hash 为 key。一次调用固定快照根 hash，嵌套 require 和嵌套 fetch 都按该快照树中的 hash 解析。在途调用持有模块 hash 引用，调用结束后按引用计数回收，注册表归零后移除模块对象。

### 动态脚本（元编程）

动态脚本编辑入口以图标放在各页「新建」按钮左侧：分发使用旗帜图标，引导使用引导图标；打开后以琥珀色提示样式区分，并显示警告。

- **分发**（应用级，接口页旗帜图标）：入口执行时运行，输入求值上下文 `{ user, tenant, headers, appKey }`，返回快照名称 / 哈希 / id；返回 `latest` 使用最新工作配置。接口网络层、定时任务执行和静态前端都会先运行 flag 选择快照。
- **接口引导**（应用级共用一份，接口页引导图标）：入口函数，接收 `{ appKey, endpoints, db, log }`，其中每个接口配置包含 `{ id, name, config: { method, path }, metadata, handler }`；引导函数返回一个网络入口 `fetch(request)`。后端运行时按快照执行接口 bootstrap 得到 fetch 入口，外层再套 flag 分发层选择快照：

```ts
// 接口引导：返回 fetch
export default function bootstrap(config: EndpointBootstrapConfig) {
  return async function fetch(request: Request) {
    // 匹配 config.endpoints，构造 ctx，调用 handler，返回 Response
  };
}
```

- **定时任务引导**（应用级共用一份，定时任务页引导图标）：入口函数，接收 `{ appKey, crons, events, db, log }`，其中每个任务配置包含 `{ id, name, config: { schedule, enabled }, metadata, handler }`；把任务注册到事件系统 `events.schedule(expression, handler)`。触发时 handler 会运行 flag 选择快照并执行对应任务入口。
- **前端引导**（每个前端应用一份，页面页引导图标）：入口函数，接收 `{ app, frontend, snapshot, evalContext, pages, basename, load, loadPage }`，默认导出函数直接使用 `react` / `react-dom/client` / `react-router-dom` 组装路由并挂载应用。

所有引导脚本都随快照按 hash 编译；脚本保存后通过订阅热更新，不重启运行时，静态预览通过平台 SSE 自动刷新。求值上下文来源：HTTP 请求头 `x-user` / `x-tenant`（或 `x-platform-user` / `x-platform-tenant`）；预览页的 `?user=&tenant=`；后台调试参数里的 `user` / `tenant` / `headers`。

### 运行时管理

- 后端运行时：连接平台，拉取配置包与快照脚本；按快照运行接口 bootstrap 组装 Hono 网络应用并由 flag 包一层，按工作快照运行定时任务 bootstrap 注册事件系统；提供数据库访问，并接受平台转发的调试运行（接口 / 定时任务 / 共享模块）。
- 平台「运行时」页展示已连接后端运行时的应用、地址、工作快照与模块注册表引用计数。
- 平台「部署」页可按应用自动生成 `docker-compose.yml` 与后端运行时环境变量配置。

### 代码约定

代码用 ESM 写（`import` / `export`），编译时去掉类型标注、不做类型检查。运行环境不提供 Node 内置模块和 npm 包。

## 后台路由

| 路径 | 作用 |
| --- | --- |
| `/admin/apps/:appKey/endpoints` | 接口列表与编辑、调试运行、分发与接口引导（应用级共用） |
| `/admin/apps/:appKey/crons` | 定时任务、手动运行与定时任务引导（应用级共用） |
| `/admin/apps/:appKey/database` | 数据库（`?tab=schema` 为模型定义） |
| `/admin/apps/:appKey/frontends/:frontendKey/pages` | 页面管理、静态预览与前端引导 |
| `/admin/code` | 共享代码 |
| `/admin/snapshots` | 快照管理 |
| `/admin/runtimes` | 已连接运行时 |
| `/admin/deploy` | 自动生成部署配置 |
| `/admin/types` | 平台类型声明 |

## 对外接口

**平台配置包与快照**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__platform/runtime/package/:appKey` | 应用配置包：`workingRoot`、脚本 hash、快照列表 |
| GET | `/__platform/runtime/snapshots/:hash` | 快照清单与全部编译后脚本对象 `{ hash, manifest, objects }` |
| GET | `/__platform/events` | SSE 订阅配置与快照变更（静态前端热刷新） |
| WS | `/__platform/runtime/ws?appKey=&kind=backend&id=&url=` | 后端运行时连接；平台推送 `{ type: 'package', package }`，转发 `{ type: 'rpc', id, method, params }` |
| GET | `/__platform/runtimes` | 已连接运行时列表（含模块注册表统计） |
| POST | `/__platform/exec` | 后台调试：转发给后端运行时执行 |

**静态前端与预览**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__preview/:appKey/:frontendKey/*` | 静态预览 shell（浏览器直接向平台拉取配置） |
| GET | `/assets/*` | 前端静态构建产物 |

**数据 API**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__data/:appKey/:model` | 行列表 `{ rows }` |
| GET | `/__data/:appKey/:model/:id` | 单行 `{ row }` |
| POST | `/__data/:appKey/:model` | 新增，返回 `{ row }` |
| PATCH | `/__data/:appKey/:model/:id` | 局部更新，返回 `{ row }` |
| DELETE | `/__data/:appKey/:model/:id` | 删除，返回 `{ ok: true }` |

## 开发

```bash
npm run typecheck
npm run build       # 修改 packages/client 或 packages/runtime/seed-src 后重新构建；已存在的 data 平台源码记录不会被覆盖
npm start           # 由 runtime 加载 data 中的 platform 应用 bootstrap 并启动
npm run start:runtime
```

默认监听 `127.0.0.1`。
