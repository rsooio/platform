import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Circle, Play, Plus, Save, Trash2 } from 'lucide-react';
import { dataApi, errorText, runApi } from '../api.ts';
import type { PlatformRecord } from '../types.ts';
import { CODE_TYPE_CONFIG, CODE_TYPE_LIST, isCodeType, randomSuffix } from '../recordTypes.tsx';
import type { CodeType } from '../recordTypes.tsx';
import { CodeEditor } from './CodeEditor.tsx';
import { btn, btnDanger, btnPrimary, cx, formatRunResult, inputCls, outputCls } from '../ui.tsx';

interface FileDraft {
  id?: string;
  type: CodeType;
  name: string;
  config: Record<string, any>;
  code: string;
}

interface TreeNode {
  name: string;
  path: string;
  children: TreeNode[];
  file?: PlatformRecord;
}

const DEFAULT_CTX = '{"params":{},"query":{},"body":{}}';

function snapshotOf(draft: FileDraft): string {
  return JSON.stringify({ name: draft.name, code: draft.code });
}

function buildTree(records: PlatformRecord[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] };
  for (const rec of records) {
    const segs = rec.name.split('/');
    let node = root;
    segs.forEach((seg, index) => {
      const nodePath = segs.slice(0, index + 1).join('/');
      let child = node.children.find((item) => item.name === seg);
      if (!child) {
        child = { name: seg, path: nodePath, children: [] };
        node.children.push(child);
      }
      if (index === segs.length - 1) child.file = rec;
      node = child;
    });
  }
  const sort = (item: TreeNode) => {
    item.children.sort((a, b) => {
      const af = a.file ? 1 : 0;
      const bf = b.file ? 1 : 0;
      if (af !== bf) return af - bf;
      return a.name.localeCompare(b.name);
    });
    item.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

function TreeItem({
  node,
  depth,
  selectedId,
  onSelect,
}: {
  node: TreeNode;
  depth: number;
  selectedId: string | null;
  onSelect: (rec: PlatformRecord) => void;
}) {
  const paddingLeft = 10 + depth * 14;
  const children = node.children.map((child) => (
    <TreeItem
      key={child.path}
      node={child}
      depth={depth + 1}
      selectedId={selectedId}
      onSelect={onSelect}
    />
  ));

  if (node.file) {
    const rec = node.file;
    const cfg = CODE_TYPE_CONFIG[rec.type as CodeType];
    const FileIcon = cfg.icon;
    const selected = selectedId === rec.id;
    return (
      <div>
        <button
          type="button"
          title={cfg.label}
          onClick={() => onSelect(rec)}
          className={cx(
            'flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left font-mono text-xs transition',
            selected ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-100',
          )}
          style={{ paddingLeft }}
        >
          <FileIcon size={14} className={cx('shrink-0', selected ? 'text-blue-500' : 'text-slate-400')} />
          <span className="truncate">{node.name}</span>
        </button>
        {children}
      </div>
    );
  }

  return (
    <div>
      <div
        className="flex items-center gap-1 py-1.5 font-mono text-xs font-semibold text-slate-500"
        style={{ paddingLeft }}
      >
        <ChevronDown size={12} className="shrink-0" />
        {node.name}
      </div>
      {children}
    </div>
  );
}

interface CodeViewProps {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function CodeView({ records, reload, notify }: CodeViewProps) {
  const files = useMemo(
    () => records.filter((rec) => isCodeType(rec.type)).sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const tree = useMemo(() => buildTree(files), [files]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<FileDraft | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [creating, setCreating] = useState(false);
  const [newType, setNewType] = useState<CodeType>('module');
  const [newPath, setNewPath] = useState('');
  const [runHandler, setRunHandler] = useState('main');
  const [runCtxText, setRunCtxText] = useState(DEFAULT_CTX);
  const [output, setOutput] = useState('');

  const dirty = draft !== null && snapshotOf(draft) !== savedSnapshot;

  const applySelection = (rec: PlatformRecord) => {
    if (!isCodeType(rec.type)) return;
    const next: FileDraft = {
      id: rec.id,
      type: rec.type,
      name: rec.name,
      config: structuredClone(rec.config),
      code: rec.code,
    };
    setSelectedId(rec.id);
    setDraft(next);
    setSavedSnapshot(snapshotOf(next));
    setRunHandler(String(rec.config.handler || 'main'));
    setOutput('');
  };

  const selectFile = (rec: PlatformRecord) => {
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    applySelection(rec);
  };

  const openCreate = () => {
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    setNewPath('');
    setCreating(true);
  };

  const createFile = async () => {
    const cfg = CODE_TYPE_CONFIG[newType];
    let name = newPath.trim().replace(/^\/+/, '');
    if (!name) return;
    if (!/\.(js|jsx)$/.test(name)) {
      name += newType === 'page' || newType === 'component' ? '.jsx' : '.js';
    }
    if (files.some((rec) => rec.name === name)) {
      notify(`文件已存在: ${name}`, 'error');
      return;
    }
    const base = name.slice(name.lastIndexOf('/') + 1).replace(/\.(js|jsx)$/, '');
    const suffix = base.replace(/[^A-Za-z0-9_-]/g, '-').toLowerCase() || randomSuffix();
    try {
      const rec = await dataApi.save({
        type: newType,
        name,
        config: cfg.defaultConfig(suffix),
        code: cfg.defaultCode(),
      });
      await reload();
      setCreating(false);
      setNewPath('');
      if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) {
        notify(`已创建 ${rec.name}`);
        return;
      }
      applySelection(rec);
      notify(`已创建 ${rec.name}`);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const save = async (silent = false): Promise<PlatformRecord | null> => {
    if (!draft) return null;
    try {
      const payload: { id?: string; type: CodeType; name: string; config: Record<string, any>; code: string } = {
        type: draft.type,
        name: draft.name.trim(),
        config: draft.config,
        code: draft.code,
      };
      if (draft.id) payload.id = draft.id;
      const rec = await dataApi.save(payload);
      await reload();
      const next: FileDraft = {
        id: rec.id,
        type: draft.type,
        name: rec.name,
        config: draft.config,
        code: rec.code,
      };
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

  const removeFile = async () => {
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

  const runCurrent = async () => {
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
    let fileName = draft.name.trim();
    if (dirty || !draft.id) {
      const saved = await save(true);
      if (!saved) return;
      fileName = saved.name;
    }
    try {
      const res = await runApi.run(fileName, runHandler.trim() || 'main', ctx as Record<string, unknown>);
      setOutput(formatRunResult(res));
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const typeCfg = draft ? CODE_TYPE_CONFIG[draft.type] : null;
  const TypeIcon = typeCfg?.icon;
  const canRun = typeCfg?.backend === true;
  const editorExt = draft && (draft.type === 'page' || draft.type === 'component') ? 'jsx' : 'js';

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-3">
          <h2 className="text-sm font-semibold text-slate-800">代码</h2>
          <button type="button" className={cx(btnPrimary, 'px-2.5 py-1 text-xs')} onClick={openCreate}>
            <Plus size={13} /> 新建
          </button>
        </div>
        {creating ? (
          <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50 p-3">
            <select
              className={cx(inputCls, 'text-xs')}
              value={newType}
              onChange={(e) => setNewType(e.target.value as CodeType)}
            >
              {CODE_TYPE_LIST.map((t) => (
                <option key={t} value={t}>
                  {CODE_TYPE_CONFIG[t].label}
                </option>
              ))}
            </select>
            <input
              autoFocus
              className={cx(inputCls, 'font-mono text-xs')}
              placeholder="路径，例如 lib/format.js"
              value={newPath}
              spellCheck={false}
              onChange={(e) => setNewPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void createFile();
                if (e.key === 'Escape') setCreating(false);
              }}
            />
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setCreating(false)}>
                取消
              </button>
              <button type="button" className={btnPrimary} onClick={() => void createFile()}>
                创建
              </button>
            </div>
          </div>
        ) : null}
        <div className="flex-1 overflow-y-auto p-2">
          {tree.length === 0 ? (
            <p className="p-3 text-sm text-slate-400">暂无文件</p>
          ) : (
            tree.map((node) => (
              <TreeItem
                key={node.path}
                node={node}
                depth={0}
                selectedId={selectedId}
                onSelect={selectFile}
              />
            ))
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col bg-slate-50">
        {!draft || !typeCfg || !TypeIcon ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">未选择文件</div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex items-center gap-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1 rounded bg-slate-200 px-1.5 py-0.5 font-medium text-slate-600">
                    <TypeIcon size={11} /> {typeCfg.label}
                  </span>
                  {dirty ? (
                    <span className="inline-flex items-center gap-1 text-amber-600">
                      <Circle size={7} className="fill-amber-500 text-amber-500" /> 未保存
                    </span>
                  ) : null}
                </div>
                <input
                  className="w-full bg-transparent font-mono text-sm font-semibold text-slate-900 outline-none"
                  value={draft.name}
                  spellCheck={false}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" className={btnPrimary} onClick={() => void save()}>
                  <Save size={14} /> 保存
                </button>
                <button type="button" className={btnDanger} onClick={() => void removeFile()}>
                  <Trash2 size={14} /> 删除
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 p-4">
              <CodeEditor
                value={draft.code}
                onChange={(code) => setDraft({ ...draft, code })}
                language="javascript"
                path={`file-${draft.id ?? 'new'}.${editorExt}`}
                className="h-full min-h-[240px] overflow-hidden rounded-lg border border-slate-200"
              />
            </div>

            {canRun ? (
              <div className="border-t border-slate-200 bg-white p-4">
                <div className="flex items-end gap-3">
                  <label className="flex w-36 shrink-0 flex-col gap-1 text-xs text-slate-500">
                    函数
                    <input
                      className={cx(inputCls, 'font-mono')}
                      value={runHandler}
                      spellCheck={false}
                      onChange={(e) => setRunHandler(e.target.value)}
                    />
                  </label>
                  <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-slate-500">
                    ctx (JSON)
                    <input
                      className={cx(inputCls, 'font-mono text-xs')}
                      value={runCtxText}
                      spellCheck={false}
                      onChange={(e) => setRunCtxText(e.target.value)}
                    />
                  </label>
                  <button type="button" className={btnPrimary} onClick={() => void runCurrent()}>
                    <Play size={14} /> 运行
                  </button>
                </div>
                {output ? <pre className={outputCls}>{output}</pre> : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
