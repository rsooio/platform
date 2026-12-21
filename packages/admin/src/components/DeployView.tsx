import { useEffect, useMemo, useState } from 'react';
import { Copy, FileCog, Play } from 'lucide-react';
import { deployApi, errorText } from '../api.ts';
import type { DeployConfig, PlatformRecord } from '../types.ts';
import { btn, btnPrimary, cx, inputCls } from '../ui.tsx';

export function DeployView({
  records,
  notify,
}: {
  records: PlatformRecord[];
  notify: (message: string, kind?: 'ok' | 'error') => void;
}) {
  const apps = useMemo(
    () => records.filter((rec) => rec.type === 'app').sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const [appKey, setAppKey] = useState(apps[0]?.name ?? '');
  const [platformUrl, setPlatformUrl] = useState(window.location.origin);
  const [runtimeUrl, setRuntimeUrl] = useState('http://127.0.0.1:4100');
  const [frontendUrl, setFrontendUrl] = useState('http://127.0.0.1:4200');
  const [config, setConfig] = useState<DeployConfig | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!appKey && apps[0]) setAppKey(apps[0].name);
  }, [apps, appKey]);

  const generate = async () => {
    if (!appKey) return;
    setLoading(true);
    try {
      setConfig(await deployApi.get(appKey, { platformUrl, runtimeUrl, frontendUrl }));
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (appKey) void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appKey]);

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`已复制${label}`);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const sections = config
    ? [
        { key: 'dockerCompose', title: 'docker-compose.yml', content: config.config.dockerCompose },
        { key: 'runtimeEnv', title: '后端运行时环境变量 (.env)', content: config.config.runtimeEnv },
        { key: 'frontendEnv', title: '前端运行时环境变量 (.env)', content: config.config.frontendEnv },
      ]
    : [];

  return (
    <div className="min-w-0 flex-1 overflow-y-auto bg-white">
      <div className="mx-auto max-w-4xl p-6">
        <h1 className="text-lg font-semibold text-slate-900">部署配置</h1>
        <p className="mt-1 text-sm text-slate-500">
          为应用自动生成平台、后端运行时、前端运行时的部署配置。
        </p>

        <div className="mt-5 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            应用
            <select className={cx(inputCls, 'text-sm')} value={appKey} onChange={(e) => setAppKey(e.target.value)}>
              {apps.map((app) => (
                <option key={app.id} value={app.name}>
                  {app.name} {app.config?.title ? `— ${app.config.title}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            平台地址（PLATFORM_URL）
            <input className={cx(inputCls, 'font-mono text-xs')} value={platformUrl} onChange={(e) => setPlatformUrl(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            后端运行时地址（PUBLIC_URL）
            <input className={cx(inputCls, 'font-mono text-xs')} value={runtimeUrl} onChange={(e) => setRuntimeUrl(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            前端运行时地址（PUBLIC_URL）
            <input className={cx(inputCls, 'font-mono text-xs')} value={frontendUrl} onChange={(e) => setFrontendUrl(e.target.value)} />
          </label>
          <div className="col-span-2 flex justify-end">
            <button type="button" className={btnPrimary} disabled={loading || !appKey} onClick={() => void generate()}>
              <Play size={14} /> {loading ? '生成中…' : '生成配置'}
            </button>
          </div>
        </div>

        {config ? (
          <div className="mt-5 flex flex-col gap-4">
            {sections.map((section) => (
              <div key={section.key} className="overflow-hidden rounded-xl border border-slate-200">
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700">
                    <FileCog size={14} /> {section.title}
                  </span>
                  <button type="button" className={btn} onClick={() => void copy(section.content, section.title)}>
                    <Copy size={13} /> 复制
                  </button>
                </div>
                <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words bg-white p-4 font-mono text-xs leading-5 text-slate-700">
                  {section.content}
                </pre>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
