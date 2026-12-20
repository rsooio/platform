import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Route,
  Routes,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { ArrowUpRight, Clock, Code, Database, FileText, RefreshCw, Route as RouteIcon } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { dataApi, errorText } from './api.ts';
import type { PlatformRecord } from './types.ts';
import { RecordsView } from './components/RecordsView.tsx';
import { CodeView } from './components/CodeView.tsx';
import { DatabaseView } from './components/DatabaseView.tsx';
import { TypesView } from './components/TypesView.tsx';
import { cx } from './ui.tsx';
import { setDefinitionNavigator, syncSharedModules } from './monaco.ts';

type ViewKey = 'pages' | 'endpoints' | 'crons' | 'code' | 'database';

interface NavItem {
  key: ViewKey;
  label: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { key: 'pages', label: '页面', icon: FileText },
  { key: 'endpoints', label: '接口', icon: RouteIcon },
  { key: 'crons', label: '定时任务', icon: Clock },
  { key: 'code', label: '代码', icon: Code },
  { key: 'database', label: '数据库', icon: Database },
];

const RECORD_BASE: Record<'page' | 'endpoint' | 'cron', string> = {
  page: 'pages',
  endpoint: 'endpoints',
  cron: 'crons',
};

const topLink =
  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100 hover:text-slate-900';
const navBase = 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition';

function NavItemLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={`/${item.key}`}
      className={({ isActive }) =>
        cx(
          navBase,
          isActive
            ? 'bg-blue-50 font-medium text-blue-700'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
        )
      }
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
  const { id } = useParams();
  const navigate = useNavigate();
  const base = RECORD_BASE[type];
  return (
    <RecordsView
      key={type}
      type={type}
      records={records}
      reload={reload}
      notify={notify}
      selectedId={id ?? null}
      onSelect={(next) => navigate(next ? `/${base}/${encodeURIComponent(next)}` : `/${base}`)}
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
        <NavLink to="/pages" className="mr-4 px-1 text-sm font-semibold tracking-tight text-slate-900">
          Platform
        </NavLink>
        <nav className="flex items-center gap-0.5">
          {NAV.slice(0, 3).map((item) => (
            <NavItemLink key={item.key} item={item} />
          ))}
          <span className="mx-2 h-4 w-px bg-slate-200" />
          {NAV.slice(3).map((item) => (
            <NavItemLink key={item.key} item={item} />
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-0.5">
          <a href="/" target="_blank" rel="noreferrer" className={topLink}>
            <ArrowUpRight size={14} /> 打开应用
          </a>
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
            <Route index element={<Navigate to="/pages" replace />} />
            <Route
              path="pages"
              element={<RecordsRoute type="page" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="pages/:id"
              element={<RecordsRoute type="page" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="endpoints"
              element={
                <RecordsRoute type="endpoint" records={records} reload={reload} notify={notify} />
              }
            />
            <Route
              path="endpoints/:id"
              element={
                <RecordsRoute type="endpoint" records={records} reload={reload} notify={notify} />
              }
            />
            <Route
              path="crons"
              element={<RecordsRoute type="cron" records={records} reload={reload} notify={notify} />}
            />
            <Route
              path="crons/:id"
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
            <Route path="*" element={<Navigate to="/pages" replace />} />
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
