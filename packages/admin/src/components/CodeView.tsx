import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Circle, FileCode2, Play, Plus, Save, Trash2 } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { dataApi, errorText, runApi } from '../api.ts';
import type { PlatformRecord } from '../types.ts';
import { CodeEditor } from './CodeEditor.tsx';
import { btn, btnDanger, btnPrimary, cx, formatRunResult, inputCls, outputCls } from '../ui.tsx';

interface FileDraft {
  id?: string;
  name: string;
  code: string;
}

interface TreeNode {
  name: string;
  path: string;
  children: TreeNode[];
  file?: PlatformRecord;
}

const DEFAULT_CTX = '{"params":{},"query":{},"body":{}}';
const SHARED_TS_TEMPLATE = `export async function main(ctx: EndpointContext) {
  return { ok: true, path: ctx.path };
}
`;
const SHARED_JS_TEMPLATE = `export async function main(ctx) {
  return { ok: true };
}
`;
const SHARED_TSX_TEMPLATE = `export default function Component({ children }: { children?: any }) {
  return <div className="card">{children}</div>;
}
`;
const SHARED_JSX_TEMPLATE = `export default function Component({ children }) {
  return <div className="card">{children}</div>;
}
`;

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
    const selected = selectedId === rec.id;
    return (
      <div>
        <button
          type="button"
          onClick={() => onSelect(rec)}
          className={cx(
            'flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left font-mono text-xs transition',
            selected ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-100',
          )}
          style={{ paddingLeft }}
        >
          <FileCode2
            size={14}
            className={cx('shrink-0', selected ? 'text-blue-500' : 'text-slate-400')}
          />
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
  const params = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const selectedName = params['*'] ?? null;

  // 代码编辑器仅用于共享代码（module 文件）
  const files = useMemo(
    () => records.filter((rec) => rec.type === 'module').sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const tree = useMemo(() => buildTree(files), [files]);
  const contextApps = useMemo(
    () => records.filter((rec) => rec.type === 'app').sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const selectedRecord = selectedName ? (files.find((rec) => rec.name === selectedName) ?? null) : null;

  const [draft, setDraft] = useState<FileDraft | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [runHandler, setRunHandler] = useState('main');
  const [runCtxText, setRunCtxText] = useState(DEFAULT_CTX);
  const [runAppKey, setRunAppKey] = useState('');
  const [output, setOutput] = useState('');
  const defaultedAppRef = useRef(false);

  const dirty = draft !== null && snapshotOf(draft) !== savedSnapshot;

  useEffect(() => {
    if (!defaultedAppRef.current && contextApps.length > 0) {
      defaultedAppRef.current = true;
      setRunAppKey(contextApps[0].name);
    }
  }, [contextApps]);

  const applySelection = (rec: PlatformRecord) => {
    const next: FileDraft = { id: rec.id, name: rec.name, code: rec.code };
    setDraft(next);
    setSavedSnapshot(snapshotOf(next));
    setRunHandler('main');
    setOutput('');
  };

  // 选中的共享文件由 URL（/code/<文件路径>）决定
  useEffect(() => {
    if (!selectedRecord) {
      setDraft(null);
      setSavedSnapshot('');
      setOutput('');
      return;
    }
    if (draft?.id === selectedRecord.id && draft.name === selectedRecord.name) return;
    applySelection(selectedRecord);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedName, selectedRecord?.id]);

  const selectFile = (rec: PlatformRecord) => {
    if (rec.name === selectedName) return;
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    navigate(`/code/${rec.name}`);
  };

  const openCreate = () => {
    if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) return;
    setNewPath('');
    setCreating(true);
  };

  const createFile = async () => {
    let name = newPath.trim().replace(/^\/+/, '');
    if (!name) return;
    if (!/\.(js|jsx|ts|tsx)$/.test(name)) name += '.ts';
    if (files.some((rec) => rec.name === name)) {
      notify(`文件已存在: ${name}`, 'error');
      return;
    }
    const code = name.endsWith('.tsx')
      ? SHARED_TSX_TEMPLATE
      : name.endsWith('.jsx')
        ? SHARED_JSX_TEMPLATE
        : name.endsWith('.ts')
          ? SHARED_TS_TEMPLATE
          : SHARED_JS_TEMPLATE;
    try {
      const rec = await dataApi.save({ type: 'module', name, config: {}, code });
      await reload();
      setCreating(false);
      setNewPath('');
      if (dirty && !window.confirm('有未保存的修改，确定放弃吗？')) {
        notify(`已创建 ${rec.name}`);
        return;
      }
      navigate(`/code/${rec.name}`);
      notify(`已创建 ${rec.name}`);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const save = async (silent = false): Promise<PlatformRecord | null> => {
    if (!draft) return null;
    try {
      const payload: { id?: string; type: 'module'; name: string; config: Record<string, never>; code: string } = {
        type: 'module',
        name: draft.name.trim(),
        config: {},
        code: draft.code,
      };
      if (draft.id) payload.id = draft.id;
      const rec = await dataApi.save(payload);
      await reload();
      const next: FileDraft = { id: rec.id, name: rec.name, code: rec.code };
      setDraft(next);
      setSavedSnapshot(snapshotOf(next));
      if (rec.name !== selectedName) navigate(`/code/${rec.name}`, { replace: true });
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
      navigate('/code');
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
      const res = await runApi.run(
        fileName,
        runHandler.trim() || 'main',
        ctx as Record<string, unknown>,
        runAppKey || undefined,
      );
      setOutput(formatRunResult(res));
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  // .tsx/.jsx 为前端共享组件，不显示运行区；.ts/.js 共享模块可在后端运行
  const canRun = draft !== null && /\.(ts|js)$/.test(draft.name);
  const extMatch = draft?.name.match(/\.(tsx?|jsx?)$/);
  const editorExt = extMatch ? extMatch[1] : 'ts';
  const editorLanguage: 'typescript' | 'javascript' = editorExt.startsWith('ts') ? 'typescript' : 'javascript';
  // 编辑器模型放在共享文件同目录下的临时文件路径，保证相对导入解析；共享文件本身由 extraLib 提供（避免同 URI 冲突）
  const editingDir =
    draft && draft.name.includes('/')
      ? draft.name.slice(0, draft.name.lastIndexOf('/') + 1).replace(/[^\w./-]/g, '_')
      : '';
  const lineParam = Number(searchParams.get('line')) || null;
  const columnParam = Number(searchParams.get('column')) || null;
  const reveal =
    draft && lineParam
      ? {
          line: lineParam,
          column: columnParam ?? 1,
          token: `${draft.name}:${lineParam}:${columnParam ?? 1}`,
        }
      : null;

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-3">
          <h2 className="text-sm font-semibold text-slate-800">共享代码</h2>
          <button type="button" className={cx(btnPrimary, 'px-2.5 py-1 text-xs')} onClick={openCreate}>
            <Plus size={13} /> 新建
          </button>
        </div>
        {creating ? (
          <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50 p-3">
            <input
              autoFocus
              className={cx(inputCls, 'font-mono text-xs')}
              placeholder="例如 lib/format.ts 或 components/Button.tsx"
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
            <p className="p-3 text-sm text-slate-400">暂无共享代码</p>
          ) : (
            tree.map((node) => (
              <TreeItem
                key={node.path}
                node={node}
                depth={0}
                selectedId={selectedRecord?.id ?? null}
                onSelect={selectFile}
              />
            ))
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
        {!draft ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">未选择文件</div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
              <div className="min-w-0 flex-1">
                {dirty ? (
                  <div className="mb-0.5 flex items-center gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1 text-amber-600">
                      <Circle size={7} className="fill-amber-500 text-amber-500" /> 未保存
                    </span>
                  </div>
                ) : null}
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

            <div className="min-h-0 flex-1">
              <CodeEditor
                value={draft.code}
                onChange={(code) => setDraft({ ...draft, code })}
                language={editorLanguage}
                path={`file:///platform/${editingDir}__editing__-${draft.id ?? 'new'}.${editorExt}`}
                className="h-full"
                reveal={reveal}
              />
            </div>

            {canRun ? (
              <div className="border-t border-slate-200 bg-white px-4 py-3">
                <div className="flex items-end gap-3">
                  <label className="flex w-40 shrink-0 flex-col gap-1 text-xs text-slate-500">
                    应用（db/fetch 上下文）
                    <select
                      className={cx(inputCls, 'text-xs')}
                      value={runAppKey}
                      onChange={(e) => setRunAppKey(e.target.value)}
                    >
                      <option value="">无应用上下文</option>
                      {contextApps.map((app) => (
                        <option key={app.id} value={app.name}>
                          {app.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex w-24 shrink-0 flex-col gap-1 text-xs text-slate-500">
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
