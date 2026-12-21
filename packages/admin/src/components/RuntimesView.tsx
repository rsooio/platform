import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Server } from 'lucide-react';
import { errorText, runtimeApi } from '../api.ts';
import type { RuntimeInfo } from '../types.ts';
import { btn, cx } from '../ui.tsx';

function formatTime(value: number): string {
  return new Date(value).toLocaleString();
}

export function RuntimesView({ notify }: { notify: (message: string, kind?: 'ok' | 'error') => void }) {
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      setRuntimes(await runtimeApi.list());
    } catch (err) {
      notify(errorText(err), 'error');
    }
  }, [notify]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  const refresh = async () => {
    setLoading(true);
    await load();
    setLoading(false);
  };

  return (
    <div className="min-w-0 flex-1 overflow-y-auto bg-white">
      <div className="mx-auto max-w-4xl p-6">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">运行时</h1>
            <p className="mt-1 text-sm text-slate-500">
              运行时通过 WebSocket 连接平台：按快照拉取编译后的脚本并订阅变更。预览与调试必须连接运行时。
            </p>
          </div>
          <button type="button" className={btn} disabled={loading} onClick={() => void refresh()}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>

        <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-6 text-slate-600">
          <div className="mb-1 font-medium text-slate-700">本地启动运行时</div>
          <pre className="font-mono">PLATFORM_URL=http://127.0.0.1:3000 APP_KEY=demo npm run start:runtime</pre>
          <pre className="font-mono">PLATFORM_URL=http://127.0.0.1:3000 APP_KEY=demo npm run start:frontend</pre>
        </div>

        {runtimes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-400">
            暂无已连接的运行时
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {runtimes.map((runtime) => {
              const stats = runtime.stats ?? {};
              const registry = (stats.registry ?? {}) as { modules?: number; refs?: number };
              return (
                <div key={runtime.id} className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cx(
                        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
                        runtime.kind === 'backend' ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700',
                      )}
                    >
                      {runtime.kind === 'backend' ? '后端运行时' : '前端运行时'}
                    </span>
                    <span className="font-mono text-sm font-medium text-slate-800">{runtime.appKey}</span>
                    <span className="font-mono text-xs text-slate-400">{runtime.id}</span>
                    <span className="ml-auto inline-flex items-center gap-1 text-xs text-emerald-600">
                      <CheckCircle2 size={13} /> 已连接
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
                    <span>
                      地址：<code className="font-mono">{runtime.url || '—'}</code>
                    </span>
                    <span>连接时间：{formatTime(runtime.connectedAt)}</span>
                    {typeof stats.workingRoot === 'string' ? (
                      <span>
                        快照：<code className="font-mono">{stats.workingRoot.slice(0, 12)}…</code>
                      </span>
                    ) : null}
                    {stats.snapshots !== undefined ? <span>命名快照：{String(stats.snapshots)}</span> : null}
                    {stats.bundles !== undefined ? <span>已缓存快照包：{String(stats.bundles)}</span> : null}
                    {runtime.kind === 'backend' ? (
                      <span>
                        模块注册表：{registry.modules ?? 0} 个模块 / 引用计数 {registry.refs ?? 0}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
