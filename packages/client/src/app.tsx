import * as React from 'react';
import { createRoot } from 'react-dom/client';
import {
  Link,
  RouterProvider,
  createBrowserRouter,
  isRouteErrorResponse,
  useRouteError,
} from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import { createLoader, runtimeExports } from './loader.ts';
import type { BootstrapData } from './types.ts';

function PageShell({ title, appName, children }: { title?: string; appName: string; children: React.ReactNode }) {
  React.useEffect(() => {
    document.title = title ? `${title} · ${appName}` : appName;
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
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : String(error);
  const stack = error instanceof Error && error.stack ? error.stack : '';
  return (
    <div className="page">
      <h1>页面渲染出错</h1>
      <pre className="error-box">{message}{stack ? `\n\n${stack}` : ''}</pre>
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

/**
 * 把一份 BootstrapData 组装成 React 应用：
 * 注册页面与共享代码模块 -> 生成路由表 -> 渲染。
 */
export function startApp(data: BootstrapData, options: { basename?: string } = {}): void {
  const loader = createLoader(data, runtimeExports);
  const appName = data.app?.title || data.app?.name || 'Platform';

  const routes: RouteObject[] = data.pages.map((page) => {
    const routePath = page.config.route || '/';
    let element: React.ReactNode;
    try {
      const Page = loader.getPage(page.id);
      element = (
        <PageShell title={page.config.title} appName={appName}>
          <Page />
        </PageShell>
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      element = <PageLoadError name={page.config.route || page.id} message={message} />;
    }
    return { path: routePath, element, errorElement: <RouteError /> };
  });
  routes.push({ path: '*', element: <NotFound /> });

  const router = options.basename
    ? createBrowserRouter(routes, { basename: options.basename })
    : createBrowserRouter(routes);
  createRoot(document.getElementById('app')!).render(<RouterProvider router={router} />);
}
