# Platform

配置中心平台。在后台配置应用——接口、定时任务、数据库、前端页面，以及跨应用复用的共享代码；外部运行时从平台拉取配置包、读写数据来运行应用。

## 快速开始

要求 Node.js ≥ 24 与 npm。

```bash
npm install
npm run build
npm start
```

打开 http://127.0.0.1:3000/admin 。首次启动自带示例应用 `demo`：一个前端应用 `web`（3 个页面）、几个接口、定时任务、`todos` 数据库和共享代码。配置数据存在 `data/store.json` 与 `data/db.json`。

## 使用方式

### 应用

一个应用有自己的接口、定时任务、数据库模型和若干前端应用。代码里用 `fetch('http://<appKey>/...')` 调用接口，`<appKey>` 是应用的标识。

在应用设置里选择依赖哪些其他应用。代码可以访问自身应用和所依赖应用的接口。

### 接口与定时任务

接口由请求方法和路径定义（路径支持 `:param`），定时任务由 node-cron 调度表达式定义，两者都写一个处理函数：

```ts
// GET /api/hello
export default async (ctx: EndpointContext) => {
  return { message: '你好，' + (ctx.query.name || 'World') };
};
```

接口的 `ctx` 提供 `method / path / params / query / body / headers / db / log`，定时任务的 `ctx` 为 `trigger / job / db / log`。返回值按 JSON 输出，返回 `undefined` 输出 204，抛出的错误带 `status` 属性时作为 HTTP 状态码。

在后台的运行面板填入 `ctx` JSON 可以执行一次接口；定时任务可以「立即运行」一次，日常调度由外部运行时负责。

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

保存后在后台直接预览页面，预览地址为 `/__preview/<appKey>/<frontendKey><route>`。页面里访问 `http(s)://<appKey>/...` 的 `fetch` 由预览环境按所属应用的依赖执行。

### 数据库

在「数据库」里定义模型字段（`string / text / number / boolean / date / json`），在「数据」页增删改查。代码里通过虚拟模块 `db` 操作当前应用的模型：

```ts
import db from 'db';
const todos = db.model('todos');
todos.list(); todos.get(id); todos.create({ text: 'x' }); todos.update(id, { done: true }); todos.remove(id); todos.count();
```

写入按模型字段校验类型与必填，`id`、`createdAt`、`updatedAt` 自动维护。

### 共享代码

后台「代码」页维护平台级文件池，按路径组织，任何应用和页面都可以引用：

```ts
import Badge from 'components/Badge';
import { create } from 'lib/todos';
```

共享文件之间可以用相对路径导入。接口和定时任务里，`db` 指向自己所属应用的数据。

### 代码约定

代码用 ESM 写（`import` / `export`），编译时去掉类型标注、不做类型检查。运行环境不提供 Node 内置模块和 npm 包。

## 后台路由

| 路径 | 作用 |
| --- | --- |
| `/admin/apps/:appKey/endpoints` | 接口列表与编辑 |
| `/admin/apps/:appKey/crons` | 定时任务 |
| `/admin/apps/:appKey/database` | 数据库（`?tab=schema` 为模型定义） |
| `/admin/apps/:appKey/frontends/:frontendKey/pages` | 页面管理与预览 |
| `/admin/code` | 共享代码 |
| `/admin/types` | 平台类型声明 |

顶栏切换应用、新建前端应用并进入对应视图。

## 对外接口

外部运行时通过以下接口运行应用。

**配置包** `GET /__platform/config/:appKey`

```json
{
  "app": { "key": "demo", "title": "示例应用", "dependencies": [] },
  "frontends": [{ "key": "web", "name": "web", "title": "示例前端", "pages": [{ "id": "…", "name": "/", "config": { "route": "/", "title": "首页" }, "code": "…", "compiled": "…" }] }],
  "endpoints": [{ "id": "…", "name": "GET /api/hello", "config": { "method": "GET", "path": "/api/hello" }, "code": "…", "compiled": "…" }],
  "crons": [],
  "models": [{ "id": "…", "name": "todos", "config": { "fields": [] } }],
  "modules": [{ "name": "components/Badge.tsx", "code": "…", "compiled": "…" }],
  "dependencies": [{ "app": { "key": "other-app", "title": "其他应用", "dependencies": [] }, "endpoints": [], "crons": [], "models": [] }]
}
```

`code` 是源码，`compiled` 是编译后的 CJS；`modules` 是全部共享代码；`dependencies` 递归展开依赖应用，每个只出现一次。

**数据 API**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/__data/:appKey/:model` | 行列表 `{ rows }` |
| GET | `/__data/:appKey/:model/:id` | 单行 `{ row }` |
| POST | `/__data/:appKey/:model` | 新增，返回 `{ row }` |
| PATCH | `/__data/:appKey/:model/:id` | 局部更新，返回 `{ row }` |
| DELETE | `/__data/:appKey/:model/:id` | 删除，返回 `{ ok: true }` |

外部运行时把 `http(s)://<appKey>/...` 解析为对应应用的服务地址，并按配置包里的依赖关系放行请求。后台自身的 `/__platform/*` 接口见 `packages/runtime/src/server.ts`。

## 开发

```bash
npm run typecheck
npm run build       # 修改 packages/client 或 packages/admin 后需重新构建
npm start           # 修改配置数据即时生效
```

默认监听 `127.0.0.1`。
