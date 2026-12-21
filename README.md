# Platform

配置中心平台 + 独立前后端运行时。在后台配置应用——接口、定时任务、数据库、前端页面、共享代码与动态脚本；配置按内容 hash 保存为不可变快照，运行时通过 WebSocket 连接平台，按快照拉取编译后的脚本并订阅变更，在本地执行。

## 快速开始

要求 Node.js ≥ 24 与 npm。

```bash
npm install
npm run build
npm start                # 平台配置中心，默认 http://127.0.0.1:3000
```

另开终端启动运行时（平台内不再提供预览/调试执行，必须连接运行时）：

```bash
PLATFORM_URL=http://127.0.0.1:3000 APP_KEY=demo npm run start:runtime   # 后端运行时 :4100
PLATFORM_URL=http://127.0.0.1:3000 APP_KEY=demo npm run start:frontend  # 前端运行时 :4200
```

打开 http://127.0.0.1:3000/admin 。首次启动自带示例应用 `demo`：前端应用 `web`（3 个页面）、几个接口、定时任务、`todos` 数据库、共享代码和 3 个动态脚本。配置数据存在 `data/`。

运行时环境变量：`PLATFORM_URL`、`APP_KEY`、`HOST`、`PORT`、`PUBLIC_URL`（可选）、`RUNTIME_ID`（可选）。

## 使用方式

### 应用

一个应用有自己的接口、定时任务、数据库模型、前端应用和动态脚本。代码里用 `fetch('http://<appKey>/...')` 调用接口，`<appKey>` 是应用的标识。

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

后台「运行 / 立即运行」会把调试请求转发给已连接的后端运行时执行；未连接后端运行时会报错。定时任务由后端运行时按调度自动执行。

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

预览必须连接前端运行时。点击后台「预览」后，iframe 连接前端运行时的 `/__preview/<appKey>/<frontendKey><route>`，可填用户 / 租户作为 flag 求值上下文。页面里访问 `http(s)://<appKey>/...` 的 `fetch` 由前端运行时转发到对应应用的后端运行时，并按快照依赖关系校验。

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
- 共享模块、页面、接口、定时任务、脚本都会编译为 CJS 并按内容 hash 存入对象存储；快照清单记录入口 hash 与依赖图（`graph[模块hash][require 路径] -> 目标 hash`）。
- 当前配置自动形成一个「工作快照」；用户创建快照只是为当前工作快照的根 hash 命名固定下来。
- 运行时模块注册表以 hash 为 key。一次调用固定快照根 hash，嵌套 require 和嵌套 fetch 都按该快照树中的 hash 解析。在途调用持有模块 hash 引用，调用结束后按引用计数回收，注册表归零后移除模块对象。

### 动态脚本（元编程）

每个应用在「脚本」页可编辑 3 个动态脚本：

| 脚本 | 运行位置 | 作用 |
| --- | --- | --- |
| `flag` | 运行时本地 | 入口执行时运行，输入求值上下文 `{ user, tenant, headers, appKey }`，返回快照名称 / 哈希 / id；返回 `latest` 使用最新工作配置 |
| `frontend-bootstrap` | 浏览器 | 前端启动脚本，接收 `ctx`，可调用 `ctx.start()` / `ctx.loadPage()` / `ctx.load(hash)` / `ctx.mount()` 自定义启动 |
| `server-bootstrap` | 后端运行时 | 入口执行前运行，接收 `(ctx, next)`，调用并返回 `next()` 执行接口 / 定时任务 / 模块入口 |

flag 脚本随配置包下发，运行时本地执行；脚本保存后通过 WebSocket 订阅广播热更新，不重启运行时。前端预览也会通过 SSE 自动刷新。

求值上下文来源：HTTP 请求头 `x-user` / `x-tenant`（或 `x-platform-user` / `x-platform-tenant`）；预览页的 `?user=&tenant=`；后台调试参数里的 `user` / `tenant` / `headers`。

### 运行时管理

- 后端运行时：连接平台，拉取配置包与快照脚本，提供应用 HTTP 接口、定时调度、数据库访问，并接受平台转发的调试运行（接口 / 定时任务 / 共享模块）。
- 前端运行时：连接平台，提供预览页面与浏览器壳；执行 flag 脚本选择快照，下发页面入口 hash、依赖图、模块对象和前端 bootstrap 脚本；代理页面 `fetch` 到后端运行时。
- 平台「运行时」页展示已连接运行时的类型、应用、地址、工作快照与模块注册表引用计数。
- 平台「部署」页可按应用自动生成 `docker-compose.yml`、后端运行时与前端运行时环境变量配置。

### 代码约定

代码用 ESM 写（`import` / `export`），编译时去掉类型标注、不做类型检查。运行环境不提供 Node 内置模块和 npm 包。

## 后台路由

| 路径 | 作用 |
| --- | --- |
| `/admin/apps/:appKey/endpoints` | 接口列表与编辑、调试运行 |
| `/admin/apps/:appKey/crons` | 定时任务与手动运行 |
| `/admin/apps/:appKey/database` | 数据库（`?tab=schema` 为模型定义） |
| `/admin/apps/:appKey/frontends/:frontendKey/pages` | 页面管理与运行时预览 |
| `/admin/apps/:appKey/scripts` | flag / 前端 bootstrap / 服务端 bootstrap 脚本 |
| `/admin/code` | 共享代码 |
| `/admin/snapshots` | 快照管理 |
| `/admin/runtimes` | 已连接运行时 |
| `/admin/deploy` | 自动生成部署配置 |
| `/admin/types` | 平台类型声明 |

## 对外接口

**平台配置包与快照**（运行时启动和订阅时使用）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__platform/runtime/package/:appKey` | 应用配置包：`workingRoot`、脚本 hash、快照列表 |
| GET | `/__platform/runtime/snapshots/:hash` | 快照清单与全部编译后脚本对象 `{ hash, manifest, objects }` |
| WS | `/__platform/runtime/ws?appKey=&kind=backend\|frontend&id=&url=` | 运行时连接；平台推送 `{ type: 'package', package }`，转发 `{ type: 'rpc', id, method, params }` |
| GET | `/__platform/runtimes` | 已连接运行时列表（含模块注册表统计） |
| POST | `/__platform/exec` | 后台调试：转发给后端运行时执行 |

**数据 API**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__data/:appKey/:model` | 行列表 `{ rows }` |
| GET | `/__data/:appKey/:model/:id` | 单行 `{ row }` |
| POST | `/__data/:appKey/:model` | 新增，返回 `{ row }` |
| PATCH | `/__data/:appKey/:model/:id` | 局部更新，返回 `{ row }` |
| DELETE | `/__data/:appKey/:model/:id` | 删除，返回 `{ ok: true }` |

**前端运行时**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__preview/:appKey/:frontendKey/*` | 预览页面 shell |
| GET | `/__runtime/bootstrap` | 执行 flag 脚本并返回快照页面、模块对象、bootstrap 脚本 |
| ALL | `/__runtime/fetch/:targetAppKey/*` | 转发页面 `fetch` 到后端运行时 |
| GET | `/__runtime/events` | SSE 订阅配置变更 |

## 开发

```bash
npm run typecheck
npm run build       # 修改 packages/client 或 packages/admin 后需重新构建
npm start           # 修改配置数据即时生效并推送给已连接运行时
npm run start:runtime
npm run start:frontend
```

默认监听 `127.0.0.1`。
