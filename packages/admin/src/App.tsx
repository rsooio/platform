import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Boxes,
  Clock,
  Code,
  Database,
  FileText,
  RefreshCw,
  Route,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { dataApi, errorText } from './api.ts';
import type { PlatformRecord } from './types.ts';
import { RecordsView } from './components/RecordsView.tsx';
import { CodeView } from './components/CodeView.tsx';
import { DatabaseView } from './components/DatabaseView.tsx';
import { cx } from './ui.tsx';

type ViewName = 'pages' | 'components' | 'endpoints' | 'crons' | 'code' | 'database';

interface NavItem {
  key: ViewName;
  label: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { key: 'pages', label: '页面', icon: FileText },
  { key: 'components', label: '组件', icon: Boxes },
  { key: 'endpoints', label: '接口', icon: Route },
  { key: 'crons', label: '定时任务', icon: Clock },
  { key: 'code', label: '代码', icon: Code },
  { key: 'database', label: '数据库', icon: Database },
];

const topLink =
  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100 hover:text-slate-900';

function NavButton({ item, active, onClick }: { item: NavItem; active: boolean; onClick: () => void }) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition',
        active
          ? 'bg-blue-50 font-medium text-blue-700'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
      )}
    >
      <Icon size={15} />
      {item.label}
    </button>
  );
}

export function App() {
  const [view, setView] = useState<ViewName>('pages');
  const [records, setRecords] = useState<PlatformRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [toast, setToast] = useState<{ id: number; message: string; kind: 'ok' | 'error' } | null>(null);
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

  const refreshAll = () => {
    void reload().catch((err) => notify(errorText(err), 'error'));
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-3">
        <div className="mr-4 px-1 text-sm font-semibold tracking-tight text-slate-900">Platform</div>
        <nav className="flex items-center gap-0.5">
          {NAV.slice(0, 4).map((item) => (
            <NavButton
              key={item.key}
              item={item}
              active={view === item.key}
              onClick={() => setView(item.key)}
            />
          ))}
          <span className="mx-2 h-4 w-px bg-slate-200" />
          {NAV.slice(4).map((item) => (
            <NavButton
              key={item.key}
              item={item}
              active={view === item.key}
              onClick={() => setView(item.key)}
            />
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-0.5">
          <a href="/" target="_blank" rel="noreferrer" className={topLink}>
            <ArrowUpRight size={14} /> 打开应用
          </a>
          <button type="button" onClick={refreshAll} className={topLink}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
      </header>

      <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {!loaded ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">加载中…</div>
        ) : view === 'pages' ? (
          <RecordsView key="pages" type="page" records={records} reload={reload} notify={notify} />
        ) : view === 'components' ? (
          <RecordsView
            key="components"
            type="component"
            records={records}
            reload={reload}
            notify={notify}
          />
        ) : view === 'endpoints' ? (
          <RecordsView
            key="endpoints"
            type="endpoint"
            records={records}
            reload={reload}
            notify={notify}
          />
        ) : view === 'crons' ? (
          <RecordsView key="crons" type="cron" records={records} reload={reload} notify={notify} />
        ) : view === 'code' ? (
          <CodeView records={records} reload={reload} notify={notify} />
        ) : (
          <DatabaseView records={records} reload={reload} notify={notify} />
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
