import type { Store } from './store.ts';
import type { RecordType } from './types.ts';

export const DEFAULT_FLAG_SCRIPT = `// 分发：入口执行时运行，根据求值上下文选择快照
// 返回快照名称 / 哈希 / id；返回 'latest' 使用最新配置
export default async (ctx: FlagContext) => {
  // ctx.user / ctx.tenant / ctx.headers / ctx.appKey 由调用方传入
  return 'latest';
};
`;

export const DEFAULT_ENDPOINT_BOOTSTRAP = `// 接口引导：接收应用全部接口配置（元数据 + 处理函数），返回网络入口 fetch
export default function bootstrap(config: EndpointBootstrapConfig) {
  const endpoints = config.endpoints;
  const db = config.db;
  const log = config.log;

  function matchPath(pattern: string, pathname: string): Record<string, string> | null {
    const patternSegs = pattern.split('/').filter(Boolean);
    const pathSegs = pathname.split('/').filter(Boolean);
    if (patternSegs.length !== pathSegs.length) return null;
    const params: Record<string, string> = {};
    for (let i = 0; i < patternSegs.length; i += 1) {
      const expected = patternSegs[i];
      let actual: string;
      try {
        actual = decodeURIComponent(pathSegs[i]);
      } catch {
        actual = pathSegs[i];
      }
      if (expected.startsWith(':')) {
        if (!actual) return null;
        params[expected.slice(1)] = actual;
      } else if (expected !== actual) {
        return null;
      }
    }
    return params;
  }

  return async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const query: Record<string, string> = {};
    url.searchParams.forEach((value: string, key: string) => {
      query[key] = value;
    });
    let matched: any = null;
    let params: Record<string, string> | null = null;
    for (const endpoint of endpoints) {
      if (String(endpoint.config.method).toUpperCase() !== method) continue;
      const candidate = matchPath(endpoint.config.path, url.pathname);
      if (candidate) {
        matched = endpoint;
        params = candidate;
        break;
      }
    }
    if (!matched || !params) {
      return new Response(JSON.stringify({ error: '接口不存在: ' + method + ' ' + url.pathname }), {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    let body: any = undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const text = await request.text();
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          return new Response(JSON.stringify({ error: '请求体不是合法的 JSON' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          });
        }
      }
    }
    const headers: Record<string, string> = {};
    request.headers.forEach((value: string, key: string) => {
      headers[key] = value;
    });
    try {
      const result = await matched.handler({
        method,
        path: url.pathname,
        params,
        query,
        body,
        headers,
        db,
        log,
      });
      if (result === undefined) return new Response(null, { status: 204 });
      return new Response(JSON.stringify(result === undefined ? null : result), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return new Response(JSON.stringify({ error: err?.message ?? String(err) }), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
  };
}
`;

export const DEFAULT_CRON_BOOTSTRAP = `// 定时任务引导：接收应用全部任务配置（元数据 + 处理函数）并注册到事件系统
export default function bootstrap(config: CronBootstrapConfig) {
  for (const job of config.crons) {
    if (job.config.enabled === false) continue;
    config.events.schedule(job.config.schedule, async () => {
      await job.handler({ trigger: 'cron', user: null, tenant: null, headers: {} });
    });
  }
}
`;

export const DEFAULT_FRONTEND_BOOTSTRAP = `// 前端引导：接收前端配置（页面元数据 + 页面组件），组装路由并挂载应用
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { Link, RouterProvider, createBrowserRouter, isRouteErrorResponse, useRouteError } from 'react-router-dom';

function PageShell({ title, appName, children }: { title?: string; appName: string; children?: any }) {
  React.useEffect(() => {
    document.title = title ? title + ' · ' + appName : appName;
  }, [title, appName]);
  return <>{children}</>;
}

function PageLoadError({ name, message }: { name: string; message: string }) {
  return (
    <div className="page">
      <h1>页面加载失败</h1>
      <p className="muted">页面：{name}</p>
      <pre className="error-box">{message}</pre>
      <p className="back"><Link className="btn" to="/">返回首页</Link></p>
    </div>
  );
}

function RouteError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? error.status + ' ' + error.statusText
    : error instanceof Error
      ? error.message
      : String(error);
  const stack = error instanceof Error && error.stack ? error.stack : '';
  return (
    <div className="page">
      <h1>页面渲染出错</h1>
      <pre className="error-box">{message}{stack ? '\\n\\n' + stack : ''}</pre>
      <p className="back"><Link className="btn" to="/">返回首页</Link></p>
    </div>
  );
}

function NotFound() {
  return (
    <div className="page">
      <h1>404</h1>
      <p className="muted">页面不存在：{window.location.pathname}</p>
      <p className="back"><Link className="btn" to="/">返回首页</Link></p>
    </div>
  );
}

export default function bootstrap(frontend: FrontendBootstrapConfig) {
  const appName = frontend.app.title || frontend.app.key;
  const routes: any[] = frontend.pages.map((page) => {
    let element: any;
    try {
      const Page = frontend.loadPage(page);
      element = (
        <PageShell title={page.title} appName={appName}>
          <Page />
        </PageShell>
      );
    } catch (err: any) {
      element = <PageLoadError name={page.route || page.id} message={err?.message ?? String(err)} />;
    }
    return { path: page.route || '/', element, errorElement: <RouteError /> };
  });
  routes.push({ path: '*', element: <NotFound /> });
  const router = createBrowserRouter(routes, { basename: frontend.basename });
  createRoot(document.getElementById('app')!).render(<RouterProvider router={router} />);
}
`;

export const SCRIPT_DEFAULTS: Record<string, string> = {
  flag: DEFAULT_FLAG_SCRIPT,
  'endpoint-bootstrap': DEFAULT_ENDPOINT_BOOTSTRAP,
  'cron-bootstrap': DEFAULT_CRON_BOOTSTRAP,
};

export const APP_SCRIPT_NAMES = Object.keys(SCRIPT_DEFAULTS);

export function defaultBootstrapFor(type: RecordType): string {
  return type === 'frontend' ? DEFAULT_FRONTEND_BOOTSTRAP : '';
}

export function ensureAppScripts(store: Store): void {
  // 旧版统一脚本迁移：只保留当前三种应用级脚本
  for (const rec of store.list('script')) {
    if (!APP_SCRIPT_NAMES.includes(rec.name)) store.forceRemove(rec.id);
  }
  for (const app of store.list('app')) {
    for (const name of APP_SCRIPT_NAMES) {
      const exists = store.list('script').some((rec) => rec.appKey === app.name && rec.name === name);
      if (!exists) {
        store.save({ type: 'script', name, config: {}, code: SCRIPT_DEFAULTS[name], appKey: app.name });
      }
    }
  }
}

export function ensureBootstraps(store: Store): void {
  // 前端引导为每个前端应用一份，旧数据补齐默认值
  for (const rec of store.list('frontend')) {
    if (typeof rec.bootstrap === 'string' && rec.bootstrap) continue;
    store.save({
      id: rec.id,
      type: rec.type,
      name: rec.name,
      config: rec.config,
      code: rec.code,
      bootstrap: DEFAULT_FRONTEND_BOOTSTRAP,
      ...(rec.appKey ? { appKey: rec.appKey } : {}),
    });
  }
}
