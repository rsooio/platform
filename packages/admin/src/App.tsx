import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BrowserRouter,
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  Clock,
  Code,
  Database,
  FileText,
  LayoutGrid,
  RefreshCw,
  Route as RouteIcon,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { dataApi, errorText } from './api.ts';
import type { PlatformRecord } from './types.ts';
import { RecordsView } from './components/RecordsView.tsx';
import { CodeView } from './components/CodeView.tsx';
import { DatabaseView } from './components/DatabaseView.tsx';
import { TypesView } from './components/TypesView.tsx';
import { AppsView } from './components/AppsView.tsx';
import { btnPrimary, cx } from './ui.tsx';
import { setDefinitionNavigator, syncSharedModules } from './monaco.ts';

type AppView = 'pages' | 'endpoints' | 'crons';

interface NavItem {
  key: AppView;
  label: string;
  icon: LucideIcon;
}

const APP_NAV: NavItem[] = [
  { key: 'pages', label: '页面', icon: FileText },
  { key: 'endpoints', label: '接口', icon: RouteIcon },
  { key: 'crons', label: '定时任务', icon: Clock },
];

const PLATFORM_NAV: Array<{ key: string; label: string; icon: LucideIcon }> = [
  { key: 'code', label: '代码', icon: Code },
  { key: 'database', label: '数据库', icon: Database },
];

const RECORD_BASE: Record<'page' | 'endpoint' | 'cron', string> = {
  page: 'pages',
  endpoint: 'endpoints',
  cron: 'crons',
};

const navBase = 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition';
const navActive = 'bg-blue-50 font-medium text-blue-700';
const navIdle = 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';
const topLink =
  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100 hover:text-slate-900';

function TopNavLink({ to, label, icon, end }: { to: string; label: string; icon: LucideIcon; end?: boolean }) {
  const Icon = icon;
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => cx(navBase, isActive ? navActive : navIdle)}
    >
      <Icon size={15} /> {label}
    </NavLink>
  );
}

function AppNavLink({ appKey, item }: { appKey: string | null; item: NavItem }) {
  const Icon = item.icon;
  if (!appKey) {
    return (
      <span className={cx(navBase, 'cursor-not-allowed text-slate-300')}>
        <Icon size={15} /> {item.label}
      </span>
    );
  }
  return (
    <NavLink
      to={`/apps/${encodeURIComponent(appKey)}/${item.key}`}
      className={({ isActive }) => cx(navBase, isActive ? navActive : navIdle)}
    >
      <Icon size={15} /> {item.label}
    </NavLink>
  );
}

interface RecordsRouteProps {
  type: 'page' | 'endpoint' | 'cron';
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

function RecordsRoute({ type, records, reload, notify }: RecordsRouteProps) {
  const { appKey = '', id } = useParams();
  const navigate = useNavigate();
  const base = RECORD_BASE[type];
  const appExists = records.some((rec) => rec.type === 'app' && rec.name === appKey);
  if (!appExists) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-slate-500">
        <div>应用不存在：{appKey}</div>
        <Link className={btnPrimary} to="/apps">
          返回应用列表
        </Link>
      </div>
    );
  }
  return (
    <RecordsView
      key={`${type}-${appKey}`}
      type={type}
      appKey={appKey}
      records={records}
      reload={reload}
      notify={notify}
      selectedId={id ?? null}
      onSelect={(next) =>
        navigate(
          next
            ? `/apps/${encodeURIComponent(appKey)}/${base}/${encodeURIComponent(next)}`
            : `/apps/${encodeURIComponent(appKey)}/${base}`,
        )
      }
    />
  );
}

interface ToastState {
  id: number;
  message: string;
  kind: 'ok' | 'error';
}

interface ShellProps {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  onRefresh: () => void;
  notify: (message: string, kind?: 'ok' | 'error') => void;
  loaded: boolean;
  toast: ToastState | null;
}

function Shell({ records, reload, onRefresh, notify, loaded, toast }: ShellProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const apps = useMemo(
    () => records.filter((rec) => rec.type === 'app').sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const appRouteMatch = location.pathname.match(/\/apps\/([^/]+)\/(pages|endpoints|crons)(?:\/|$)/);
  const routeAppKey = appRouteMatch ? decodeURIComponent(appRouteMatch[1]) : null;
  const routeView = appRouteMatch ? (appRouteMatch[2] as AppView) : null;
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

  const switchApp = (key: string) => {
    if (!key) return;
    setLastAppKey(key);
    try {
      window.localStorage.setItem('platform:lastApp', key);
    } catch {
      // ignore
    }
    navigate(`/apps/${encodeURIComponent(key)}/${routeView ?? 'pages'}`);
  };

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
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-3">
        <NavLink to="/apps" className="mr-3 px-1 text-sm font-semibold tracking-tight text-slate-900">
          Platform
        </NavLink>
        <nav className="flex items-center gap-0.5">
          <TopNavLink to="/apps" label="应用" icon={LayoutGrid} end />
          <select
            value={activeAppKey ?? ''}
            onChange={(e) => switchApp(e.target.value)}
            title="切换应用"
            className="mx-1 max-w-44 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-700 outline-none transition focus:border-blue-500"
          >
            {apps.length === 0 ? <option value="">无应用</option> : null}
            {apps.length > 0 && !activeAppKey ? <option value="">选择应用</option> : null}
            {apps.map((app) => (
              <option key={app.id} value={app.name}>
                {app.name}
                {app.config.title ? ` · ${app.config.title}` : ''}
              </option>
            ))}
          </select>
          {APP_NAV.map((item) => (
            <AppNavLink key={item.key} appKey={activeAppKey} item={item} />
          ))}
          <span className="mx-2 h-4 w-px bg-slate-200" />
          {PLATFORM_NAV.map((item) => (
            <TopNavLink key={item.key} to={`/${item.key}`} label={item.label} icon={item.icon} />
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-0.5">
          <button type="button" onClick={onRefresh} className={topLink}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
      </header>

      <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {!loaded ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">加载中…</div>
        ) : (
          <Routes>
            <Route index element={<Navigate to="/apps" replace />} />
            <Route path="apps" element={<AppsView records={records} reload={reload} notify={notify} />} />
            <Route
              path="apps/:appKey/pages"
              element={<RecordsRoute type="page" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="apps/:appKey/pages/:id"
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
            <Route
              path="code"
              element={<CodeView records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="code/*"
              element={<CodeView records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="database"
              element={<DatabaseView records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="database/:model"
              element={<DatabaseView records={records} reload={reload} notify={notify} />}
            />
            <Route path="types" element={<TypesView />} />
            <Route path="*" element={<Navigate to="/apps" replace />} />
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

  const onRefresh = () => {
    void reload().catch((err) => notify(errorText(err), 'error'));
  };

  return (
    <BrowserRouter basename="/admin">
      <Shell
        records={records}
        reload={reload}
        onRefresh={onRefresh}
        notify={notify}
        loaded={loaded}
        toast={toast}
      />
    </BrowserRouter>
  );
}
