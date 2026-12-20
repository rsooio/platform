import { useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { btn } from '../ui.tsx';

export function PreviewOverlay({ url, onClose }: { url: string; onClose: () => void }) {
  const [nonce, setNonce] = useState(0);
  return (
    <div className="fixed inset-0 z-50 flex bg-slate-900/40 p-4">
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5">
          <span className="shrink-0 text-sm font-medium text-slate-700">预览</span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-400">{url}</span>
          <button type="button" className={btn} onClick={() => setNonce((n) => n + 1)}>
            <RefreshCw size={14} /> 刷新
          </button>
          <button type="button" className={btn} onClick={onClose}>
            <X size={14} /> 关闭
          </button>
        </div>
        <iframe key={nonce} src={url} title="预览" className="min-h-0 w-full flex-1 border-0 bg-white" />
      </div>
    </div>
  );
}
