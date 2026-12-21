import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useAdmin } from './AdminContext.tsx';
import { CodeView } from './components/CodeView.tsx';
import { DatabaseView } from './components/DatabaseView.tsx';
import { DeployView } from './components/DeployView.tsx';
import { RecordsView } from './components/RecordsView.tsx';
import { RuntimesView } from './components/RuntimesView.tsx';
import { SnapshotsView } from './components/SnapshotsView.tsx';
import { TypesView } from './components/TypesView.tsx';
import type { PlatformRecord } from './types.ts';

const RECORD_BASE: Record<'page' | 'endpoint' | 'cron', string> = {
  page: 'pages',
  endpoint: 'endpoints',
  cron: 'crons',
};

export function RootRedirectPage() {
  const { records } = useAdmin();
  const apps = records
    .filter((rec) => rec.type === 'app')
    .sort((a, b) => a.name.localeCompare(b.name));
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

export function RecordsPage({ type }: { type: 'page' | 'endpoint' | 'cron' }) {
  const { records, reload, notify } = useAdmin();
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

export function DatabasePage() {
  const { records, reload, notify } = useAdmin();
  const { appKey = '' } = useParams();
  const app = records.find((rec) => rec.type === 'app' && rec.name === appKey);
  if (!app) return <Navigate to="/" replace />;
  return <DatabaseView records={records} reload={reload} notify={notify} />;
}

export function SnapshotsPage() {
  const { notify } = useAdmin();
  return <SnapshotsView notify={notify} />;
}

export function RuntimesPage() {
  const { notify } = useAdmin();
  return <RuntimesView notify={notify} />;
}

export function DeployPage() {
  const { records, notify } = useAdmin();
  return <DeployView records={records} notify={notify} />;
}

export function CodePage() {
  const { records, reload, notify } = useAdmin();
  return <CodeView records={records} reload={reload} notify={notify} />;
}

export function TypesPage() {
  return <TypesView />;
}

export function NotFoundPage() {
  return (
    <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
      页面不存在
    </div>
  );
}

export type { PlatformRecord };
