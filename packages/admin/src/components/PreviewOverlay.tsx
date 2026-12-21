import { useMemo, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { btn, inputCls } from '../ui.tsx';

interface PreviewOverlayProps {
  runtimeUrl: string;
  runtimeLabel?: string;
  appKey: string;
  frontendKey: string;
  route: string;
  onClose: () => void;
}

export function PreviewOverlay({
  runtimeUrl,
  runtimeLabel,
  appKey,
  frontendKey,
  route,
  onClose,
}: PreviewOverlayProps) {
  const [nonce, setNonce] = useState(0);
  const [user, setUser] = useState('');
  const [tenant, setTenant] = useState('');
  const base = runtimeUrl.replace(/\/+$/, '');
  const path = route.startsWith('/') ? route : `/${route}`;
  const url = useMemo(() => {
    const query = new URLSearchParams();
    if (user.trim()) query.set('user', user.trim());
    if (tenant.trim()) query.set('tenant', tenant.trim());
    const suffix = query.toString();
    return `${base}/__preview/${encodeURIComponent(appKey)}/${encodeURIComponent(frontendKey)}${path}${suffix ? `?${suffix}` : ''}`;
  }, [base, appKey, frontendKey, path, user, tenant]);

  return (
    <div className="fixed inset-0 z-50 flex bg-slate-900/40 p-4">
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
          <span className="shrink-0 text-sm font-medium text-slate-700">运行时预览</span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-400">{url}</span>
          <input
            className={`${inputCls} w-24 shrink-0 px-2 py-1 text-xs`}
            placeholder="用户"
            value={user}
            onChange={(e) => setUser(e.target.value)}
          />
          <input
            className={`${inputCls} w-24 shrink-0 px-2 py-1 text-xs`}
            placeholder="租户"
            value={tenant}
            onChange={(e) => setTenant(e.target.value)}
          />
          <button type="button" className={btn} onClick={() => setNonce((n) => n + 1)}>
            <RefreshCw size={14} /> 刷新
          </button>
          <button type="button" className={btn} onClick={onClose}>
            <X size={14} /> 关闭
          </button>
        </div>
        {runtimeLabel ? (
          <div className="border-b border-slate-100 bg-slate-50 px-4 py-1.5 text-xs text-slate-500">
            已连接{runtimeLabel}
          </div>
        ) : null}
        <iframe key={nonce} src={url} title="预览" className="min-h-0 w-full flex-1 border-0 bg-white" />
      </div>
    </div>
  );
}
