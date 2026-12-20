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
  group: 'data' | 'dev';
}

const NAV: NavItem[] = [
  { key: 'pages', label: '页面', icon: FileText, group: 'data' },
  { key: 'components', label: '组件', icon: Boxes, group: 'data' },
  { key: 'endpoints', label: '接口', icon: Route, group: 'data' },
  { key: 'crons', label: '定时任务', icon: Clock, group: 'data' },
  { key: 'code', label: '代码', icon: Code, group: 'dev' },
  { key: 'database', label: '数据库', icon: Database, group: 'dev' },
];

function NavButton({ item, active, onClick }: { item: NavItem; active: boolean; onClick: () => void }) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition',
        active
          ? 'bg-slate-800 font-medium text-white'
          : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
      )}
    >
      <Icon size={16} />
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
    <div className="flex h-screen overflow-hidden bg-slate-100 text-slate-900">
      <aside className="flex w-56 shrink-0 flex-col bg-slate-900 text-slate-300">
        <div className="px-5 pb-4 pt-5">
          <div className="text-base font-semibold tracking-tight text-white">Platform</div>
          <div className="mt-0.5 text-xs text-slate-400">数据中心 · 代码 · 数据库</div>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 pb-4">
          <div className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            数据中心
          </div>
          {NAV.filter((item) => item.group === 'data').map((item) => (
            <NavButton
              key={item.key}
              item={item}
              active={view === item.key}
              onClick={() => setView(item.key)}
            />
          ))}
          <div className="px-2 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            开发
          </div>
          {NAV.filter((item) => item.group === 'dev').map((item) => (
            <NavButton
              key={item.key}
              item={item}
              active={view === item.key}
              onClick={() => setView(item.key)}
            />
          ))}
        </nav>
        <div className="space-y-0.5 border-t border-slate-800 p-3 text-xs">
          <a
            href="/"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <ArrowUpRight size={14} /> 打开应用
          </a>
          <button
            type="button"
            onClick={refreshAll}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <RefreshCw size={14} /> 刷新数据
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 overflow-hidden">
        {!loaded ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            加载数据中心…
          </div>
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
            'fixed bottom-6 right-6 z-[70] max-w-md rounded-lg px-4 py-2.5 text-sm text-white shadow-lg',
            toast.kind === 'error' ? 'bg-red-600' : 'bg-slate-900',
          )}
        >
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
