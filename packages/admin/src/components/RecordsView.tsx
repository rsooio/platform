import { useEffect, useMemo, useRef, useState } from 'react';
import { Circle, Compass, ExternalLink, Flag, Pencil, Play, Plus, RefreshCw, Save, Settings2, Trash2 } from 'lucide-react';
import { dataApi, errorText, runApi } from '../api.ts';
import type { JobState, PlatformRecord, RecordDraft } from '../types.ts';
import { CODE_TYPE_CONFIG, randomSuffix } from '../recordTypes.tsx';
import type { CodeType, FieldDef } from '../recordTypes.tsx';
import { CodeEditor } from './CodeEditor.tsx';
import { PreviewOverlay } from './PreviewOverlay.tsx';
import { FrontendModal } from './FrontendModal.tsx';
import { DangerScriptModal } from './DangerScriptModal.tsx';
import { Modal, btn, btnDanger, btnPrimary, cx, formatRunResult, inputCls, outputCls } from '../ui.tsx';

type RecordsType = Exclude<CodeType, 'module'>;


function toDraft(rec: PlatformRecord): RecordDraft {
  return {
    id: rec.id,
    type: rec.type,
    config: structuredClone(rec.config),
    code: rec.code,
    appKey: rec.appKey,
    frontend: rec.frontend,
  };
}

function snapshotOf(draft: RecordDraft): string {
  return JSON.stringify({ config: draft.config, code: draft.code });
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

interface MetaModalProps {
  title: string;
  submitLabel: string;
  fields: FieldDef[];
  initial: Record<string, any>;
  onClose: () => void;
  onSubmit: (values: Record<string, any>) => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

function MetaModal({ title, submitLabel, fields, initial, onClose, onSubmit, notify }: MetaModalProps) {
  const [values, setValues] = useState<Record<string, any>>(initial);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    try {
      await onSubmit(values);
      onClose();
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {fields.map((field) => (
          <FieldControl
            key={field.key}
            field={field}
            value={values[field.key]}
            onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
          />
        ))}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={btn} onClick={onClose}>
          取消
        </button>
        <button type="button" className={btnPrimary} disabled={saving} onClick={() => void submit()}>
          {submitLabel}
        </button>
      </div>
    </Modal>
  );
}

interface RecordsViewProps {
  type: RecordsType;
  appKey: string;
  frontendKey?: string;
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export function RecordsView({ type, appKey, frontendKey, records, reload, notify, selectedId, onSelect }: RecordsViewProps) {
  const config = CODE_TYPE_CONFIG[type];
  const Icon = config.icon;
  const items = useMemo(
    () =>
      records
        .filter(
          (rec) =>
            rec.type === type &&
            rec.appKey === appKey &&
            (type !== 'page' || rec.frontend === frontendKey),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [records, type, appKey, frontendKey],
  );

  const selectedRecord = selectedId ? (items.find((rec) => rec.id === selectedId) ?? null) : null;
  const frontendRecord =
    type === 'page' && frontendKey
      ? records.find(
          (rec) => rec.type === 'frontend' && rec.appKey === appKey && rec.name === frontendKey,
        ) ?? null
      : null;

  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<RecordDraft | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [output, setOutput] = useState('');
  const [runCtxText, setRunCtxText] = useState('{}');
  const [cronJobs, setCronJobs] = useState<JobState[]>([]);
  const [metaModal, setMetaModal] = useState<{ mode: 'create' | 'edit'; config: Record<string, any> } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [frontendEditOpen, setFrontendEditOpen] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [endpointBootstrapOpen, setEndpointBootstrapOpen] = useState(false);
  const [cronBootstrapOpen, setCronBootstrapOpen] = useState(false);
  const [frontendBootstrapOpen, setFrontendBootstrapOpen] = useState(false);

  const dirty = draft !== null && snapshotOf(draft) !== savedSnapshot;
  const filtered = items.filter((rec) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    const title = type === 'page' ? String(rec.config.title ?? '') : '';
    return rec.name.toLowerCase().includes(q) || title.toLowerCase().includes(q);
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

  const setEndpointCtxFromPath = (path: unknown) => {
    if (type === 'endpoint') {
      setRunCtxText(JSON.stringify(defaultEndpointCtx(String(path ?? '')), null, 2));
    }
  };

  const applyRecord = (rec: PlatformRecord) => {
    const next = toDraft(rec);
    setDraft(next);
    setSavedSnapshot(snapshotOf(next));
    setOutput('');
  };

  // 选中记录由 URL 中的 id 决定
  useEffect(() => {
    if (!selectedRecord) {
      setDraft(null);
      setSavedSnapshot('');
      setOutput('');
      return;
    }
    if (draft?.id === selectedRecord.id) return;
    applyRecord(selectedRecord);
    setEndpointCtxFromPath(selectedRecord.config.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, selectedRecord?.id]);

  const selectRecord = (rec: PlatformRecord) => {
    if (rec.id === selectedId) {
      if (!dirty) return;
      if (!window.confirm('有未保存的修改，确定放弃吗？')) return;
      applyRecord(rec);
      setEndpointCtxFromPath(rec.config.path);
      return;
    }
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    onSelect(rec.id);
  };

  const createRecord = async (values: Record<string, any>) => {
    const rec = await dataApi.save({
      type,
      config: values,
      code: config.defaultCode(),
      appKey,
      ...(type === 'page' ? { frontend: frontendKey } : {}),
    });
    await reload();
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) {
      notify('已创建');
      return;
    }
    onSelect(rec.id);
    notify('已创建');
  };

  const updateMeta = async (values: Record<string, any>) => {
    if (!draft) return;
    const rec = await dataApi.save({
      id: draft.id,
      type: draft.type,
      config: values,
      code: draft.code,
      appKey: draft.appKey ?? appKey,
      ...(type === 'page' ? { frontend: draft.frontend ?? frontendKey } : {}),
    });
    await reload();
    const next = toDraft(rec);
    setDraft(next);
    setSavedSnapshot(snapshotOf(next));
    setEndpointCtxFromPath(rec.config.path);
    notify('已保存');
  };

  const save = async (silent = false): Promise<PlatformRecord | null> => {
    if (!draft) return null;
    try {
      const payload: RecordDraft = {
        type: draft.type,
        config: draft.config,
        code: draft.code,
        appKey: draft.appKey ?? appKey,
        ...(type === 'page' ? { frontend: draft.frontend ?? frontendKey } : {}),
      };
      if (draft.id) payload.id = draft.id;
      const rec = await dataApi.save(payload);
      const next = toDraft(rec);
      await reload();
      setDraft(next);
      setSavedSnapshot(snapshotOf(next));
      if (!draft.id) onSelect(rec.id);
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
    if (!window.confirm(`确定删除「${config.describe(draft)}」吗？`)) return;
    try {
      await dataApi.remove(draft.id);
      await reload();
      onSelect(null);
      notify('已删除');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const preview = async () => {
    if (!draft) return;
    if (!frontendKey) return;
    const saved = await save(true);
    if (!saved) return;
    setPreviewOpen(true);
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
    let recordId = draft.id;
    if (!recordId || dirty) {
      const saved = await save(true);
      if (!saved) return;
      recordId = saved.id;
    }
    try {
      const res = await runApi.runRecord(recordId!, ctx as Record<string, unknown>);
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
  const scriptRecord = (name: string) =>
    records.find((rec) => rec.type === 'script' && rec.appKey === appKey && rec.name === name) ?? null;
  const saveAppScript = async (name: string, code: string) => {
    const rec = scriptRecord(name);
    await dataApi.save({
      ...(rec?.id ? { id: rec.id } : {}),
      type: 'script',
      name,
      config: {},
      code,
      appKey,
    });
    await reload();
    notify('已保存，运行时将热更新');
  };

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-800">{config.label}</h2>
            <div className="flex items-center gap-1">
              {frontendRecord ? (
                <button
                  type="button"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                  title={`编辑前端应用 ${frontendRecord.name}`}
                  aria-label={`编辑前端应用 ${frontendRecord.name}`}
                  onClick={() => setFrontendEditOpen(true)}
                >
                  <Pencil size={14} />
                </button>
              ) : null}

              {type === 'endpoint' ? (
                <>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-amber-600 transition hover:bg-amber-50"
                    title="分发"
                    aria-label="分发"
                    onClick={() => setFlagOpen(true)}
                  >
                    <Flag size={14} />
                  </button>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-amber-600 transition hover:bg-amber-50"
                    title="接口引导"
                    aria-label="接口引导"
                    onClick={() => setEndpointBootstrapOpen(true)}
                  >
                    <Compass size={14} />
                  </button>
                </>
              ) : null}
              {type === 'cron' ? (
                <button
                  type="button"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-amber-600 transition hover:bg-amber-50"
                  title="定时任务引导"
                  aria-label="定时任务引导"
                  onClick={() => setCronBootstrapOpen(true)}
                >
                  <Compass size={14} />
                </button>
              ) : null}
              {type === 'page' && frontendRecord ? (
                <button
                  type="button"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-amber-600 transition hover:bg-amber-50"
                  title="前端引导"
                  aria-label="前端引导"
                  onClick={() => setFrontendBootstrapOpen(true)}
                >
                  <Compass size={14} />
                </button>
              ) : null}
              <button
                type="button"
                className={cx(btnPrimary, 'px-2.5 py-1 text-xs')}
                onClick={() =>
                  setMetaModal({ mode: 'create', config: config.defaultConfig(randomSuffix()) })
                }
              >
                <Plus size={13} /> 新建
              </button>
            </div>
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
              const sub = type === 'page' ? String(rec.config.title ?? '') : '';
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
                    <span className="truncate">{desc}</span>
                  </span>
                  {sub ? (
                    <span className="mt-0.5 block truncate pl-[19px] text-xs text-slate-500">{sub}</span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
        {!draft ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            未选择{config.label}
          </div>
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
                <div className="truncate font-mono text-lg font-semibold text-slate-900">
                  {config.describe(draft)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className={btn}
                  onClick={() =>
                    setMetaModal({ mode: 'edit', config: structuredClone(draft.config) })
                  }
                >
                  <Settings2 size={14} /> 元数据
                </button>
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

            <div className="min-h-0 flex-1">
              <CodeEditor
                value={draft.code}
                onChange={(code) => setDraft({ ...draft, code })}
                language="typescript"
                path={`file:///platform/__views__/${type}-${draft.id ?? 'new'}.${type === 'page' ? 'tsx' : 'ts'}`}
                className="h-full"
              />
            </div>

            {type === 'endpoint' ? (
              <div className="border-t border-slate-200 bg-white px-4 py-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-700">测试</span>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      className={btn}
                      onClick={() => setEndpointCtxFromPath(draft.config.path)}
                    >
                      <RefreshCw size={14} /> 重置参数
                    </button>
                    <button type="button" className={btnPrimary} onClick={() => void runEndpoint()}>
                      <Play size={14} /> 运行
                    </button>
                  </div>
                </div>
                <textarea
                  className="h-24 w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs leading-5 text-slate-800 outline-none focus:border-blue-500"
                  value={runCtxText}
                  spellCheck={false}
                  onChange={(e) => setRunCtxText(e.target.value)}
                />
                {output ? <pre className={outputCls}>{output}</pre> : null}
              </div>
            ) : null}

            {type === 'cron' ? (
              <div className="border-t border-slate-200 bg-white px-4 py-3">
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
          </>
        )}
      </div>

      {previewOpen && draft ? (
        <PreviewOverlay
          appKey={appKey}
          frontendKey={frontendKey ?? ''}
          route={String(draft.config.route ?? '/')}
          onClose={() => setPreviewOpen(false)}
        />
      ) : null}

      {frontendEditOpen && frontendRecord ? (
        <FrontendModal
          appKey={appKey}
          frontend={frontendRecord}
          onClose={() => setFrontendEditOpen(false)}
          reload={reload}
          notify={notify}
        />
      ) : null}

      {flagOpen ? (
        <DangerScriptModal
          title="分发"
          description="入口执行时运行，输入求值上下文 { user, tenant, headers }，返回快照名称 / 哈希 / id；返回 latest 使用最新配置。"
          code={scriptRecord('flag')?.code ?? ''}
          path={`file:///platform/__views__/flag-${appKey}.ts`}
          onSave={(code) => saveAppScript('flag', code)}
          onClose={() => setFlagOpen(false)}
        />
      ) : null}

      {endpointBootstrapOpen ? (
        <DangerScriptModal
          title="接口引导"
          description="入口函数：接收应用全部接口配置（元数据 + 处理函数），返回一个 fetch(request) 入口。运行时按快照组装，再由分发脚本选择快照。"
          code={scriptRecord('endpoint-bootstrap')?.code ?? ''}
          path={`file:///platform/__views__/endpoint-bootstrap-${appKey}.ts`}
          onSave={(code) => saveAppScript('endpoint-bootstrap', code)}
          onClose={() => setEndpointBootstrapOpen(false)}
        />
      ) : null}

      {cronBootstrapOpen ? (
        <DangerScriptModal
          title="定时任务引导"
          description="入口函数：接收应用全部定时任务配置（元数据 + 处理函数），注册到事件系统 events.schedule(expression, handler)。"
          code={scriptRecord('cron-bootstrap')?.code ?? ''}
          path={`file:///platform/__views__/cron-bootstrap-${appKey}.ts`}
          onSave={(code) => saveAppScript('cron-bootstrap', code)}
          onClose={() => setCronBootstrapOpen(false)}
        />
      ) : null}

      {frontendBootstrapOpen && frontendRecord ? (
        <DangerScriptModal
          title="前端引导"
          description="入口函数：接收前端配置（页面元数据 + 页面组件），组装路由并挂载应用；修改后静态预览热更新。"
          code={frontendRecord.bootstrap ?? ''}
          language="typescript"
          path={`file:///platform/__views__/frontend-${frontendRecord.name}-bootstrap.tsx`}
          onSave={async (code) => {
            await dataApi.save({
              id: frontendRecord.id,
              type: 'frontend',
              name: frontendRecord.name,
              config: frontendRecord.config,
              code: frontendRecord.code,
              bootstrap: code,
              appKey,
            });
            await reload();
            notify('已保存，运行时将热更新');
          }}
          onClose={() => setFrontendBootstrapOpen(false)}
        />
      ) : null}

      {metaModal ? (
        <MetaModal
          key={`${metaModal.mode}-${draft?.id ?? 'new'}`}
          title={metaModal.mode === 'create' ? `新建${config.label}` : `编辑${config.label}元数据`}
          submitLabel={metaModal.mode === 'create' ? '创建' : '保存'}
          fields={config.fields}
          initial={metaModal.config}
          onClose={() => setMetaModal(null)}
          onSubmit={metaModal.mode === 'create' ? createRecord : updateMeta}
          notify={notify}
        />
      ) : null}
    </div>
  );
}
