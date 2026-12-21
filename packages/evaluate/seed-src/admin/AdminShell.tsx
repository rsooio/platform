import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Camera, Clock, Code, Database, Rocket, Route as RouteIcon, Server } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAdmin } from './AdminContext.tsx';
import { AppSwitcher } from './components/AppSwitcher.tsx';
import { FrontendSwitcher } from './components/FrontendSwitcher.tsx';
import { cx } from './ui.tsx';

interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
}

const APP_NAV: NavItem[] = [
  { key: 'endpoints', label: '接口', icon: RouteIcon },
  { key: 'crons', label: '定时任务', icon: Clock },
  { key: 'database', label: '数据库', icon: Database },
];

const navBase = 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition';
const navActive = 'bg-blue-50 font-medium text-blue-700';
const navIdle = 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';

export function AdminShell() {
  const { records, reload, notify, loaded, toast } = useAdmin();
  const location = useLocation();
  const apps = useMemo(
    () => records.filter((rec) => rec.type === 'app').sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const appRouteMatch = location.pathname.match(
    /\/apps\/([^/]+)\/(frontends|endpoints|crons|database)(?:\/|$)/,
  );
  const routeAppKey = appRouteMatch ? decodeURIComponent(appRouteMatch[1]) : null;
  const routeAppValid = routeAppKey && apps.some((app) => app.name === routeAppKey) ? routeAppKey : null;

  const [lastAppKey, setLastAppKey] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('platform:lastApp');
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (routeAppValid && lastAppKey !== routeAppValid) {
      setLastAppKey(routeAppValid);
      try {
        window.localStorage.setItem('platform:lastApp', routeAppValid);
      } catch {
        // ignore
      }
    }
  }, [routeAppValid, lastAppKey]);

  const activeAppKey =
    routeAppValid ??
    (lastAppKey && apps.some((app) => app.name === lastAppKey) ? lastAppKey : apps[0]?.name ?? null);
  const activeApp = activeAppKey ? apps.find((app) => app.name === activeAppKey) ?? null : null;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-2">
        <AppSwitcher apps={apps} activeAppKey={activeAppKey} reload={reload} notify={notify} />
        <span className="mx-1 h-5 w-px bg-slate-200" />
        <nav className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
          {activeApp
            ? APP_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.key}
                    to={`/apps/${encodeURIComponent(activeApp.name)}/${item.key}`}
                    className={({ isActive }) => cx(navBase, isActive ? navActive : navIdle)}
                  >
                    <Icon size={15} /> {item.label}
                  </NavLink>
                );
              })
            : null}
          {activeApp ? (
            <FrontendSwitcher
              appKey={activeApp.name}
              records={records}
              reload={reload}
              notify={notify}
            />
          ) : null}
        </nav>
        <div className="ml-auto flex items-center gap-0.5">
          <NavLink to="/snapshots" className={({ isActive }) => cx(navBase, isActive ? navActive : navIdle)}>
            <Camera size={15} /> 快照
          </NavLink>
          <NavLink to="/runtimes" className={({ isActive }) => cx(navBase, isActive ? navActive : navIdle)}>
            <Server size={15} /> 运行时
          </NavLink>
          <NavLink to="/deploy" className={({ isActive }) => cx(navBase, isActive ? navActive : navIdle)}>
            <Rocket size={15} /> 部署
          </NavLink>
          <NavLink to="/code" className={({ isActive }) => cx(navBase, isActive ? navActive : navIdle)}>
            <Code size={15} /> 代码
          </NavLink>
        </div>
      </header>

      <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {!loaded ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">加载中…</div>
        ) : (
          <Outlet />
        )}
      </main>

      {toast ? (
        <div
          key={toast.id}
          className={cx(
            'fixed bottom-6 right-6 z-[70] max-w-md rounded-lg border bg-white px-4 py-2.5 text-sm shadow-lg',
            toast.kind === 'error' ? 'border-red-200 text-red-600' : 'border-slate-200 text-slate-800',
          )}
        >
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
