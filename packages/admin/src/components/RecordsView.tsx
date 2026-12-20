import { useEffect, useMemo, useRef, useState } from 'react';
import { Circle, ExternalLink, Play, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { dataApi, errorText, runApi } from '../api.ts';
import type { JobState, PlatformRecord, RecordDraft } from '../types.ts';
import { CODE_TYPE_CONFIG, randomSuffix } from '../recordTypes.tsx';
import type { CodeType, FieldDef } from '../recordTypes.tsx';
import { CodeEditor } from './CodeEditor.tsx';
import { btn, btnDanger, btnPrimary, cx, formatRunResult, inputCls, outputCls } from '../ui.tsx';

type RecordsType = Exclude<CodeType, 'module'>;

function toDraft(rec: PlatformRecord): RecordDraft {
  return { id: rec.id, type: rec.type, name: rec.name, config: structuredClone(rec.config), code: rec.code };
}

function snapshotOf(draft: RecordDraft): string {
  return JSON.stringify({ name: draft.name, config: draft.config, code: draft.code });
}

function defaultEndpointCtx(path: string): Record<string, unknown> {
  const params: Record<string, string> = {};
  for (const seg of String(path || '').split('/')) {
    if (seg.startsWith(':') && seg.length > 1) params[seg.slice(1)] = '';
  }
  return { params, query: {}, body: {} };
}

function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

interface FieldControlProps {
  field: FieldDef;
  value: any;
  onChange: (value: any) => void;
}

function FieldControl({ field, value, onChange }: FieldControlProps) {
  if (field.kind === 'checkbox') {
    return (
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-slate-700">{field.label}</span>
        <span className="flex h-[36px] items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            className="h-4 w-4 accent-blue-600"
            checked={!!value}
            onChange={(e) => onChange(e.target.checked)}
          />
          {value ? '启用' : '停用'}
        </span>
      </label>
    );
  }
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-slate-700">{field.label}</span>
      {field.kind === 'select' ? (
        <select className={inputCls} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {field.options?.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={inputCls}
          value={String(value ?? '')}
          placeholder={field.placeholder}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}

interface RecordsViewProps {
  type: RecordsType;
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function RecordsView({ type, records, reload, notify }: RecordsViewProps) {
  const config = CODE_TYPE_CONFIG[type];
  const Icon = config.icon;
  const items = useMemo(
    () => records.filter((rec) => rec.type === type).sort((a, b) => a.name.localeCompare(b.name)),
    [records, type],
  );

  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<RecordDraft | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [output, setOutput] = useState('');
  const [runCtxText, setRunCtxText] = useState('{}');
  const [cronJobs, setCronJobs] = useState<JobState[]>([]);

  const dirty = draft !== null && snapshotOf(draft) !== savedSnapshot;
  const filtered = items.filter((rec) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return rec.name.toLowerCase().includes(q) || config.describe(rec).toLowerCase().includes(q);
  });

  const refreshCronJobs = async () => {
    try {
      setCronJobs(await runApi.crons());
    } catch {
      // 状态面板是辅助信息，失败时忽略
    }
  };

  useEffect(() => {
    if (type !== 'cron') return;
    void refreshCronJobs();
    const timer = window.setInterval(() => {
      void refreshCronJobs();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [type]);

  const selectRecord = (rec: PlatformRecord) => {
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    const next = toDraft(rec);
    setSelectedId(rec.id);
    setDraft(next);
    setSavedSnapshot(snapshotOf(next));
    setOutput('');
    if (rec.type === 'endpoint') {
      setRunCtxText(JSON.stringify(defaultEndpointCtx(String(rec.config.path ?? '')), null, 2));
    }
  };

  const startNew = () => {
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    const suffix = randomSuffix();
    const next: RecordDraft = {
      type,
      name: config.defaultPath(suffix),
      config: config.defaultConfig(suffix),
      code: config.defaultCode(),
    };
    setSelectedId(null);
    setDraft(next);
    setSavedSnapshot('__new__');
    setOutput('');
    if (type === 'endpoint') {
      setRunCtxText(JSON.stringify(defaultEndpointCtx(String(next.config.path ?? '')), null, 2));
    }
  };

  const update = (patch: Partial<RecordDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const updateConfig = (key: string, value: unknown) => {
    setDraft((current) =>
      current ? { ...current, config: { ...current.config, [key]: value } } : current,
    );
  };

  const save = async (silent = false): Promise<PlatformRecord | null> => {
    if (!draft) return null;
    try {
      const payload: RecordDraft = {
        type: draft.type,
        name: draft.name.trim(),
        config: draft.config,
        code: draft.code,
      };
      if (draft.id) payload.id = draft.id;
      const rec = await dataApi.save(payload);
      const next = toDraft(rec);
      await reload();
      setSelectedId(rec.id);
      setDraft(next);
      setSavedSnapshot(snapshotOf(next));
      if (!silent) notify('已保存');
      return rec;
    } catch (err) {
      notify(errorText(err), 'error');
      return null;
    }
  };

  const saveRef = useRef<() => void>(() => {});
  saveRef.current = () => {
    void save();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const removeRecord = async () => {
    if (!draft?.id) return;
    if (!window.confirm(`确定删除「${draft.name}」吗？`)) return;
    try {
      await dataApi.remove(draft.id);
      await reload();
      setSelectedId(null);
      setDraft(null);
      setSavedSnapshot('');
      setOutput('');
      notify('已删除');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const preview = async () => {
    if (!draft) return;
    const win = window.open('about:blank', '_blank');
    const saved = await save(true);
    if (saved) {
      if (win) win.location.href = saved.config.route;
      else window.open(saved.config.route, '_blank');
    } else {
      win?.close();
    }
  };

  const runEndpoint = async () => {
    if (!draft) return;
    let ctx: unknown;
    try {
      ctx = JSON.parse(runCtxText || '{}');
    } catch {
      notify('调用参数不是合法的 JSON', 'error');
      return;
    }
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) {
      notify('调用参数必须是 JSON 对象', 'error');
      return;
    }
    let file = draft.name.trim();
    let cfg = draft.config;
    if (dirty || !draft.id) {
      const saved = await save(true);
      if (!saved) return;
      file = saved.name;
      cfg = saved.config;
    }
    try {
      const res = await runApi.run(file, String(cfg.handler || 'main'), ctx as Record<string, unknown>);
      setOutput(formatRunResult(res));
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const runCronNow = async () => {
    if (!draft) return;
    let id = draft.id;
    if (dirty || !id) {
      const saved = await save(true);
      if (!saved) return;
      id = saved.id;
    }
    try {
      const res = await runApi.runCron(id!);
      setOutput(formatRunResult(res));
      void refreshCronJobs();
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const job = cronJobs.find((item) => item.id === draft?.id);
  const editorExt = type === 'page' || type === 'component' ? 'jsx' : 'js';

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-800">{config.label}</h2>
            <button
              type="button"
              className={cx(btnPrimary, 'px-2.5 py-1 text-xs')}
              onClick={startNew}
            >
              <Plus size={13} /> 新建
            </button>
          </div>
          <input
            className={inputCls}
            placeholder="搜索"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="p-3 text-sm text-slate-400">暂无</p>
          ) : (
            filtered.map((rec) => {
              const desc = config.describe(rec);
              return (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => selectRecord(rec)}
                  className={cx(
                    'mb-1 flex w-full flex-col rounded-lg px-2.5 py-2 text-left transition',
                    selectedId === rec.id ? 'bg-blue-50 text-blue-700' : 'hover:bg-slate-100',
                  )}
                >
                  <span className="flex items-center gap-1.5 truncate font-mono text-xs font-medium">
                    <Icon size={13} className="shrink-0 text-slate-400" />
                    <span className="truncate">{rec.name}</span>
                  </span>
                  {desc ? (
                    <span className="mt-0.5 block truncate pl-[19px] text-xs text-slate-500">{desc}</span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-slate-50">
        {!draft ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            未选择{config.label}
          </div>
        ) : (
          <div className="mx-auto w-full max-w-4xl p-5">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1 rounded bg-slate-200 px-1.5 py-0.5 font-medium text-slate-600">
                    <Icon size={11} /> {config.label}
                  </span>
                  {dirty ? (
                    <span className="inline-flex items-center gap-1 text-amber-600">
                      <Circle size={7} className="fill-amber-500 text-amber-500" /> 未保存
                    </span>
                  ) : null}
                </div>
                <input
                  className="w-full bg-transparent font-mono text-lg font-semibold text-slate-900 outline-none placeholder:text-slate-300"
                  value={draft.name}
                  placeholder="文件路径"
                  spellCheck={false}
                  onChange={(e) => update({ name: e.target.value })}
                />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {type === 'page' ? (
                  <button type="button" className={btn} onClick={() => void preview()}>
                    <ExternalLink size={14} /> 预览
                  </button>
                ) : null}
                <button type="button" className={btnPrimary} onClick={() => void save()}>
                  <Save size={14} /> 保存
                </button>
                {draft.id ? (
                  <button type="button" className={btnDanger} onClick={() => void removeRecord()}>
                    <Trash2 size={14} /> 删除
                  </button>
                ) : null}
              </div>
            </div>

            {config.fields.length > 0 ? (
              <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {config.fields.map((field) => (
                  <FieldControl
                    key={field.key}
                    field={field}
                    value={draft.config[field.key]}
                    onChange={(value) => updateConfig(field.key, value)}
                  />
                ))}
              </div>
            ) : null}

            <CodeEditor
              value={draft.code}
              onChange={(code) => update({ code })}
              language="javascript"
              path={`record-${type}-${draft.id ?? 'new'}.${editorExt}`}
              className="h-[46vh] min-h-[280px] overflow-hidden rounded-lg border border-slate-200"
            />

            {type === 'endpoint' ? (
              <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-700">测试</span>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      className={btn}
                      onClick={() =>
                        setRunCtxText(
                          JSON.stringify(defaultEndpointCtx(String(draft.config.path ?? '')), null, 2),
                        )
                      }
                    >
                      <RefreshCw size={14} /> 重置参数
                    </button>
                    <button type="button" className={btnPrimary} onClick={() => void runEndpoint()}>
                      <Play size={14} /> 运行
                    </button>
                  </div>
                </div>
                <textarea
                  className="h-32 w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs leading-5 text-slate-800 outline-none focus:border-blue-500"
                  value={runCtxText}
                  spellCheck={false}
                  onChange={(e) => setRunCtxText(e.target.value)}
                />
                {output ? <pre className={outputCls}>{output}</pre> : null}
              </div>
            ) : null}

            {type === 'cron' ? (
              <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-700">状态</span>
                  <button type="button" className={btnPrimary} onClick={() => void runCronNow()}>
                    <Play size={14} /> 立即运行
                  </button>
                </div>
                {job ? (
                  <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1.5 text-xs">
                    <dt className="text-slate-500">状态</dt>
                    <dd className="text-slate-700">
                      {job.running ? '运行中' : job.enabled ? '已启用' : '已停用'}
                    </dd>
                    <dt className="text-slate-500">最近运行</dt>
                    <dd className="text-slate-700">{formatTime(job.lastRun)}</dd>
                    <dt className="text-slate-500">耗时</dt>
                    <dd className="text-slate-700">
                      {job.durationMs !== undefined ? `${job.durationMs} ms` : '—'}
                    </dd>
                    {job.lastError ? (
                      <>
                        <dt className="text-slate-500">错误</dt>
                        <dd className="break-words text-red-600">{job.lastError}</dd>
                      </>
                    ) : null}
                    {job.lastResult !== undefined && job.lastResult !== null ? (
                      <>
                        <dt className="text-slate-500">返回值</dt>
                        <dd>
                          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] leading-5 text-slate-700">
                            {JSON.stringify(job.lastResult, null, 2)}
                          </pre>
                        </dd>
                      </>
                    ) : null}
                  </dl>
                ) : (
                  <p className="text-xs text-slate-400">未运行</p>
                )}
                {output ? <pre className={outputCls}>{output}</pre> : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
