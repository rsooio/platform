import { useEffect, useMemo, useState } from 'react';
import { Circle, FileCode2, Save } from 'lucide-react';
import { dataApi, errorText } from '../api.ts';
import type { PlatformRecord } from '../types.ts';
import { CodeEditor } from './CodeEditor.tsx';
import { btnPrimary, cx } from '../ui.tsx';

const SCRIPT_ORDER = ['flag', 'frontend-bootstrap', 'server-bootstrap'];

const SCRIPT_INFO: Record<string, { title: string; description: string }> = {
  flag: {
    title: 'flag 分发',
    description: '入口执行时运行，输入求值上下文 { user, tenant, headers }，返回快照名称 / 哈希 / id；返回 latest 使用最新配置。',
  },
  'frontend-bootstrap': {
    title: '前端 bootstrap',
    description: '前端运行时在浏览器执行，接收 ctx，可调用 ctx.start() / ctx.loadPage() / ctx.mount() 自定义启动逻辑。',
  },
  'server-bootstrap': {
    title: '服务端 bootstrap',
    description: '服务端入口执行前运行，接收 (ctx, next)，调用并返回 next() 执行接口或定时任务入口。',
  },
};

interface Draft {
  id: string;
  name: string;
  code: string;
}

interface ScriptsViewProps {
  appKey: string;
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function ScriptsView({ appKey, records, reload, notify }: ScriptsViewProps) {
  const scripts = useMemo(
    () =>
      records
        .filter((rec) => rec.type === 'script' && rec.appKey === appKey)
        .sort((a, b) => SCRIPT_ORDER.indexOf(a.name) - SCRIPT_ORDER.indexOf(b.name)),
    [records, appKey],
  );
  const [selectedName, setSelectedName] = useState('flag');
  const selected = scripts.find((rec) => rec.name === selectedName) ?? scripts[0] ?? null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedCode, setSavedCode] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!selected) {
      setDraft(null);
      setSavedCode('');
      return;
    }
    setDraft({ id: selected.id, name: selected.name, code: selected.code });
    setSavedCode(selected.code);
  }, [selected?.id, selected?.name]);

  const dirty = draft !== null && draft.code !== savedCode;

  const select = (name: string) => {
    if (name === selected?.name) return;
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    setSelectedName(name);
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await dataApi.save({
        id: draft.id,
        type: 'script',
        name: draft.name,
        config: {},
        code: draft.code,
        appKey,
      });
      await reload();
      setSavedCode(draft.code);
      notify('已保存，运行时将热更新');
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const info = selected ? SCRIPT_INFO[selected.name] ?? { title: selected.name, description: '' } : null;

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-3">
          <h2 className="text-sm font-semibold text-slate-800">动态脚本</h2>
          <p className="mt-1 text-xs text-slate-400">应用 {appKey} 可编辑的引导脚本</p>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {scripts.map((rec) => {
            const item = SCRIPT_INFO[rec.name] ?? { title: rec.name, description: '' };
            const active = selected?.name === rec.name;
            return (
              <button
                key={rec.id}
                type="button"
                onClick={() => select(rec.name)}
                className={cx(
                  'mb-1 flex w-full flex-col rounded-lg px-2.5 py-2 text-left transition',
                  active ? 'bg-blue-50 text-blue-700' : 'hover:bg-slate-100',
                )}
              >
                <span className="flex items-center gap-1.5 truncate text-sm font-medium">
                  <FileCode2 size={14} className="shrink-0 text-slate-400" /> {item.title}
                </span>
                <span className="mt-0.5 block pl-[20px] font-mono text-[11px] text-slate-400">{rec.name}</span>
              </button>
            );
          })}
          {scripts.length === 0 ? <p className="p-3 text-sm text-slate-400">暂无脚本</p> : null}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
        {!draft || !info ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">未选择脚本</div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0 flex-1">
                {dirty ? (
                  <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1 text-amber-600">
                      <Circle size={7} className="fill-amber-500 text-amber-500" /> 未保存
                    </span>
                  </div>
                ) : null}
                <div className="text-sm font-semibold text-slate-900">{info.title}</div>
                <div className="mt-0.5 text-xs text-slate-500">{info.description}</div>
              </div>
              <button type="button" className={btnPrimary} disabled={saving || !dirty} onClick={() => void save()}>
                <Save size={14} /> 保存
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <CodeEditor
                value={draft.code}
                onChange={(code) => setDraft({ ...draft, code })}
                language="typescript"
                path={`file:///platform/__views__/script-${draft.name}.ts`}
                className="h-full"
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
