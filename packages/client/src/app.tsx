import * as React from 'react';
import * as RouterDOM from 'react-router-dom';
import {
  Link,
  RouterProvider,
  createBrowserRouter,
  isRouteErrorResponse,
  useRouteError,
} from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { HashLoader } from './loader.ts';
import type { BootstrapData, PageData } from './types.ts';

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

export interface StartOptions {
  basename?: string;
  pages?: PageData[];
}

export interface FrontendBootstrapContext {
  app: BootstrapData['app'];
  frontend: BootstrapData['frontend'];
  snapshot: string;
  evalContext: BootstrapData['evalContext'];
  pages: PageData[];
  load(hash: string): any;
  loadPage(ref: string | PageData): React.ComponentType<any>;
  start(options?: StartOptions): Root;
  mount(element: React.ReactNode): Root;
  React: typeof React;
  RouterDOM: typeof RouterDOM;
  h: typeof React.createElement;
}

export function createAppContext(
  data: BootstrapData,
  loader: HashLoader,
  options: { basename: string },
): { ctx: FrontendBootstrapContext; start: (opts?: StartOptions) => Root; mount: (el: React.ReactNode) => Root } {
  const appName = data.app?.title || data.app?.key || 'Platform';

  const render = (element: React.ReactNode): Root => {
    const container = document.getElementById('app');
    if (!container) throw new Error('找不到挂载节点 #app');
    container.innerHTML = '';
    const root = createRoot(container);
    root.render(element);
    return root;
  };

  const start = (startOptions: StartOptions = {}): Root => {
    const pages = startOptions.pages ?? data.pages;
    const routes: RouteObject[] = pages.map((page) => {
      let element: React.ReactNode;
      try {
        const Page = loader.loadComponent(page.entry, `页面「${page.route || page.id}」`);
        element = (
          <PageShell title={page.title} appName={appName}>
            <Page />
          </PageShell>
        );
      } catch (err) {
        element = <PageLoadError name={page.route || page.id} message={err instanceof Error ? err.message : String(err)} />;
      }
      return { path: page.route || '/', element, errorElement: <RouteError /> };
    });
    routes.push({ path: '*', element: <NotFound /> });
    const basename = startOptions.basename ?? options.basename;
    const router = basename ? createBrowserRouter(routes, { basename }) : createBrowserRouter(routes);
    return render(<RouterProvider router={router} />);
  };

  const mount = (element: React.ReactNode): Root => render(element);

  const ctx: FrontendBootstrapContext = {
    app: data.app,
    frontend: data.frontend,
    snapshot: data.snapshot,
    evalContext: data.evalContext,
    pages: data.pages,
    load: (hash: string) => loader.load(hash),
    loadPage: (ref: string | PageData) => {
      const page =
        typeof ref === 'string' ? data.pages.find((item) => item.id === ref || item.entry === ref) : ref;
      if (!page) throw new Error(`找不到页面: ${String(ref)}`);
      return loader.loadComponent(page.entry, `页面「${page.route || page.id}」`);
    },
    start,
    mount,
    React,
    RouterDOM,
    h: React.createElement,
  };

  return { ctx, start, mount };
}
