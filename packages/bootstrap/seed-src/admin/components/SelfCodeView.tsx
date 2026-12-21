import { useEffect, useMemo, useState } from 'react';
import { FileCode2, RefreshCw, Save } from 'lucide-react';
import { errorText, selfCodeApi } from '../api.ts';
import type { PlatformCodeFile, PlatformSnapshotInfo } from '../types.ts';
import { CodeEditor } from './CodeEditor.tsx';
import { btn, btnPrimary, cx } from '../ui.tsx';

interface SelfCodeViewProps {
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function SelfCodeView({ notify }: SelfCodeViewProps) {
  const [files, setFiles] = useState<PlatformCodeFile[]>([]);
  const [snapshot, setSnapshot] = useState<PlatformSnapshotInfo | null>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const selectFile = (file: PlatformCodeFile) => {
    setSelectedName(file.name);
    setDraft(file.code);
  };

  useEffect(() => {
    void (async () => {
      try {
        const data = await selfCodeApi.list();
        setFiles(data.files);
        setSnapshot(data.snapshot);
        if (data.files.length > 0) selectFile(data.files[0]);
      } catch (err) {
        notify(errorText(err), 'error');
      }
    })();
  }, [notify]);

  const current = useMemo(() => files.find((file) => file.name === selectedName) ?? null, [files, selectedName]);
  const dirty = current ? current.code !== draft : false;

  const save = async () => {
    if (!selectedName || saving) return;
    setSaving(true);
    try {
      const result = await selfCodeApi.save(selectedName, draft);
      setFiles((prev) => prev.map((file) => (file.name === selectedName ? result.record : file)));
      setSnapshot(result.snapshot);
      notify('平台代码已保存，重启后加载新的服务端代码');
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const rebuild = async () => {
    try {
      const result = await selfCodeApi.rebuild();
      setSnapshot(result.snapshot);
      notify('平台快照已重建');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-white">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-50">
        <div className="border-b border-slate-200 px-3 py-2 text-xs font-semibold text-slate-500">
          平台源码文件
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {files.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() => selectFile(file)}
              className={cx(
                'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left font-mono text-xs transition',
                file.name === selectedName ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-100',
              )}
            >
              <FileCode2 size={14} className="shrink-0 text-slate-400" />
              <span className="truncate">{file.name}</span>
            </button>
          ))}
        </div>
        <div className="border-t border-slate-200 p-3 text-[11px] leading-4 text-slate-500">
          <div className="truncate font-mono" title={snapshot?.root}>
            root: {snapshot?.root.slice(0, 12) ?? '—'}
          </div>
          <div className="mt-1">修改 admin 代码后刷新即生效；修改 server 代码需重启。</div>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-sm font-semibold text-slate-900">{selectedName ?? '未选择文件'}</div>
            {dirty ? <div className="text-xs text-amber-600">未保存</div> : null}
          </div>
          <button type="button" className={btn} onClick={() => void rebuild()}>
            <RefreshCw size={14} /> 重建快照
          </button>
          <button type="button" className={btnPrimary} disabled={!dirty || saving} onClick={() => void save()}>
            <Save size={14} /> {saving ? '编译中…' : '保存并编译'}
          </button>
        </div>
        <div className="min-h-0 flex-1">
          {current ? (
            <CodeEditor
              value={draft}
              onChange={setDraft}
              language={selectedName?.endsWith('.json') ? 'json' : 'typescript'}
              path={`file:///selfhost/${selectedName}`}
              className="h-full"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">请选择文件</div>
          )}
        </div>
      </section>
    </div>
  );
}
