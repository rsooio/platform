import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { Camera, Clock, Code, Database, FileCode2, Rocket, Route as RouteIcon, Server } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { dataApi, errorText } from './api.ts';
import type { PlatformRecord } from './types.ts';
import { RecordsView } from './components/RecordsView.tsx';
import { CodeView } from './components/CodeView.tsx';
import { DatabaseView } from './components/DatabaseView.tsx';
import { TypesView } from './components/TypesView.tsx';
import { ScriptsView } from './components/ScriptsView.tsx';
import { SnapshotsView } from './components/SnapshotsView.tsx';
import { RuntimesView } from './components/RuntimesView.tsx';
import { DeployView } from './components/DeployView.tsx';
import { FrontendSwitcher } from './components/FrontendSwitcher.tsx';
import { AppSwitcher } from './components/AppSwitcher.tsx';
import { cx } from './ui.tsx';
import { setDefinitionNavigator, syncSharedModules } from './monaco.ts';

interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
}

const APP_NAV: NavItem[] = [
  { key: 'endpoints', label: '接口', icon: RouteIcon },
  { key: 'crons', label: '定时任务', icon: Clock },
  { key: 'database', label: '数据库', icon: Database },
  { key: 'scripts', label: '脚本', icon: FileCode2 },
];

const RECORD_BASE: Record<'page' | 'endpoint' | 'cron', string> = {
  page: 'pages',
  endpoint: 'endpoints',
  cron: 'crons',
};

const navBase = 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition';
const navActive = 'bg-blue-50 font-medium text-blue-700';
const navIdle = 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';

function RootRedirect({ apps }: { apps: PlatformRecord[] }) {
  if (apps.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-slate-500">
        <div className="text-base font-medium text-slate-700">暂无应用</div>
        <div className="text-xs text-slate-400">点击左上角按钮新建应用</div>
      </div>
    );
  }
  let last: string | null = null;
  try {
    last = window.localStorage.getItem('platform:lastApp');
  } catch {
    // ignore
  }
  const target = apps.find((app) => app.name === last) ?? apps[0];
  return <Navigate to={`/apps/${encodeURIComponent(target.name)}/endpoints`} replace />;
}

interface RecordsRouteProps {
  type: 'page' | 'endpoint' | 'cron';
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

function RecordsRoute({ type, records, reload, notify }: RecordsRouteProps) {
  const { appKey = '', frontendKey, id } = useParams();
  const navigate = useNavigate();
  const app = records.find((rec) => rec.type === 'app' && rec.name === appKey);
  if (!app) return <Navigate to="/" replace />;

  let prefix: string;
  if (type === 'page') {
    const frontend = records.find(
      (rec) => rec.type === 'frontend' && rec.appKey === appKey && rec.name === frontendKey,
    );
    if (!frontend) return <Navigate to={`/apps/${encodeURIComponent(appKey)}/endpoints`} replace />;
    prefix = `/apps/${encodeURIComponent(appKey)}/frontends/${encodeURIComponent(frontend.name)}/pages`;
  } else {
    prefix = `/apps/${encodeURIComponent(appKey)}/${RECORD_BASE[type]}`;
  }

  return (
    <RecordsView
      key={`${type}-${appKey}-${frontendKey ?? ''}`}
      type={type}
      appKey={appKey}
      frontendKey={frontendKey}
      records={records}
      reload={reload}
      notify={notify}
      selectedId={id ?? null}
      onSelect={(next) => navigate(next ? `${prefix}/${encodeURIComponent(next)}` : prefix)}
    />
  );
}

function DatabaseRoute({
  records,
  reload,
  notify,
}: {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}) {
  const { appKey = '' } = useParams();
  const app = records.find((rec) => rec.type === 'app' && rec.name === appKey);
  if (!app) return <Navigate to="/" replace />;
  return <DatabaseView records={records} reload={reload} notify={notify} />;
}

function ScriptsRoute({
  records,
  reload,
  notify,
}: {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}) {
  const { appKey = '' } = useParams();
  const app = records.find((rec) => rec.type === 'app' && rec.name === appKey);
  if (!app) return <Navigate to="/" replace />;
  return <ScriptsView appKey={appKey} records={records} reload={reload} notify={notify} />;
}

interface ToastState {
  id: number;
  message: string;
  kind: 'ok' | 'error';
}

interface ShellProps {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
  loaded: boolean;
  toast: ToastState | null;
}

function Shell({ records, reload, notify, loaded, toast }: ShellProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const apps = useMemo(
    () => records.filter((rec) => rec.type === 'app').sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const appRouteMatch = location.pathname.match(
    /\/apps\/([^/]+)\/(frontends|endpoints|crons|database|scripts)(?:\/|$)/,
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

  useEffect(() => {
    setDefinitionNavigator(({ path, line, column }) => {
      const query = line ? `?line=${line}&column=${column ?? 1}` : '';
      if (path.startsWith('__types__/')) {
        navigate(`/types${query}`);
        return true;
      }
      if (path.startsWith('__views__/') || path.includes('__editing__-')) return false;
      navigate(`/code/${path}${query}`);
      return true;
    });
    return () => setDefinitionNavigator(null);
  }, [navigate]);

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
          <Routes>
            <Route index element={<RootRedirect apps={apps} />} />
            <Route
              path="apps/:appKey/frontends/:frontendKey/pages"
              element={<RecordsRoute type="page" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="apps/:appKey/frontends/:frontendKey/pages/:id"
              element={<RecordsRoute type="page" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="apps/:appKey/endpoints"
              element={<RecordsRoute type="endpoint" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="apps/:appKey/endpoints/:id"
              element={<RecordsRoute type="endpoint" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="apps/:appKey/crons"
              element={<RecordsRoute type="cron" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="apps/:appKey/crons/:id"
              element={<RecordsRoute type="cron" records={records} reload={reload} notify={notify} />}
            />
            <Route path="apps/:appKey/scripts" element={<ScriptsRoute records={records} reload={reload} notify={notify} />} />
            <Route
              path="apps/:appKey/database"
              element={<DatabaseRoute records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="apps/:appKey/database/:model"
              element={<DatabaseRoute records={records} reload={reload} notify={notify} />}
            />
            <Route path="snapshots" element={<SnapshotsView notify={notify} />} />
            <Route path="runtimes" element={<RuntimesView notify={notify} />} />
            <Route path="deploy" element={<DeployView records={records} notify={notify} />} />
            <Route path="code" element={<CodeView records={records} reload={reload} notify={notify} />} />
            <Route path="code/*" element={<CodeView records={records} reload={reload} notify={notify} />} />
            <Route path="types" element={<TypesView />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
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

export function App() {
  const [records, setRecords] = useState<PlatformRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  const notify = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => {
    setToast({ id: Date.now(), message, kind });
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setToast(null), kind === 'error' ? 4500 : 2200);
  }, []);

  const reload = useCallback(async () => {
    setRecords(await dataApi.list());
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await reload();
      } catch (err) {
        notify(errorText(err), 'error');
      } finally {
        setLoaded(true);
      }
    })();
  }, [reload, notify]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  useEffect(() => {
    syncSharedModules(
      records.filter((rec) => rec.type === 'module').map((rec) => ({ name: rec.name, code: rec.code })),
    );
  }, [records]);

  return (
    <BrowserRouter basename="/admin">
      <Shell records={records} reload={reload} notify={notify} loaded={loaded} toast={toast} />
    </BrowserRouter>
  );
}
