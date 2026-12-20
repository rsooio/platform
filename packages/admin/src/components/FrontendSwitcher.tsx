import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { LayoutGrid, Plus } from 'lucide-react';
import type { PlatformRecord } from '../types.ts';
import { cx } from '../ui.tsx';
import { FrontendModal } from './FrontendModal.tsx';

const navBase = 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition';
const navActive = 'bg-blue-50 font-medium text-blue-700';
const navIdle = 'text-slate-600 hover:bg-slate-100 hover:text-slate-900';

interface FrontendSwitcherProps {
  appKey: string;
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function FrontendSwitcher({ appKey, records, reload, notify }: FrontendSwitcherProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const frontends = useMemo(
    () =>
      records
        .filter((rec) => rec.type === 'frontend' && rec.appKey === appKey)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [records, appKey],
  );
  const [createOpen, setCreateOpen] = useState(false);

  const routeFrontend = (() => {
    const match = location.pathname.match(/\/apps\/[^/]+\/frontends\/([^/]+)(?:\/|$)/);
    return match ? decodeURIComponent(match[1]) : null;
  })();

  const enter = (frontend: PlatformRecord) => {
    navigate(`/apps/${encodeURIComponent(appKey)}/frontends/${encodeURIComponent(frontend.name)}/pages`);
  };

  return (
    <>
      {frontends.map((frontend) => {
        const active = frontend.name === routeFrontend;
        return (
          <button
            key={frontend.id}
            type="button"
            onClick={() => enter(frontend)}
            title={frontend.name}
            className={cx('shrink-0', navBase, active ? navActive : navIdle)}
          >
            <LayoutGrid size={14} /> {String(frontend.config?.title ?? '') || frontend.name}
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setCreateOpen(true)}
        className="ml-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        title="新建前端应用"
        aria-label="新建前端应用"
      >
        <Plus size={15} />
      </button>
      {createOpen ? (
        <FrontendModal
          appKey={appKey}
          frontend={null}
          onClose={() => setCreateOpen(false)}
          reload={reload}
          notify={notify}
        />
      ) : null}
    </>
  );
}
