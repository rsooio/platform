import { useCallback, useEffect, useState } from 'react';
import { Camera, Hash, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { errorText, snapshotApi } from '../api.ts';
import type { SnapshotMeta } from '../types.ts';
import { btn, btnDanger, btnPrimary, cx, inputCls } from '../ui.tsx';

function shortHash(hash: string): string {
  return hash ? `${hash.slice(0, 12)}…` : '—';
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString();
}

export function SnapshotsView({ notify }: { notify: (message: string, kind?: 'ok' | 'error') => void }) {
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [workingRoot, setWorkingRoot] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await snapshotApi.list();
      setSnapshots(data.snapshots);
      setWorkingRoot(data.workingRoot);
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setCreating(true);
    try {
      const res = await snapshotApi.create({ name: name.trim(), message: message.trim() });
      setName('');
      setMessage('');
      await load();
      notify(`已创建快照 ${res.snapshot.name}`);
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setCreating(false);
    }
  };

  const remove = async (snapshot: SnapshotMeta) => {
    if (!window.confirm(`确定删除快照「${snapshot.name}」吗？`)) return;
    try {
      await snapshotApi.remove(snapshot.id);
      await load();
      notify('已删除');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const rename = async (snapshot: SnapshotMeta) => {
    const next = window.prompt('新的快照名称', snapshot.name);
    if (next === null || next.trim() === snapshot.name) return;
    try {
      await snapshotApi.rename(snapshot.id, next.trim());
      await load();
      notify('已重命名');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  return (
    <div className="min-w-0 flex-1 overflow-y-auto bg-white">
      <div className="mx-auto max-w-4xl p-6">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">快照</h1>
            <p className="mt-1 text-sm text-slate-500">
              快照按内容 hash 存储，创建后不可变；可命名、可删除。flag 分发脚本返回快照名称 / 哈希 / id 选择版本。
            </p>
          </div>
          <button type="button" className={btn} onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>

        <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-medium text-slate-700">
            <Hash size={14} /> 当前工作配置
            <code className="rounded bg-white px-1.5 py-0.5 font-mono text-xs text-slate-500" title={workingRoot}>
              {shortHash(workingRoot)}
            </code>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex w-52 flex-col gap-1 text-xs text-slate-500">
              名称
              <input
                className={cx(inputCls, 'text-sm')}
                placeholder="例如 v1.0"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="flex min-w-52 flex-1 flex-col gap-1 text-xs text-slate-500">
              说明（可选）
              <input
                className={cx(inputCls, 'text-sm')}
                placeholder="本次快照包含的变更"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
            <button type="button" className={btnPrimary} disabled={creating} onClick={() => void create()}>
              <Camera size={14} /> {creating ? '创建中…' : '创建快照'}
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="w-48 px-4 py-2.5 font-medium">名称</th>
                <th className="w-44 px-4 py-2.5 font-medium">hash</th>
                <th className="px-4 py-2.5 font-medium">说明</th>
                <th className="w-44 px-4 py-2.5 font-medium">创建时间</th>
                <th className="w-28 px-4 py-2.5 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-400">
                    暂无快照，点击上方「创建快照」保存当前配置
                  </td>
                </tr>
              ) : (
                [...snapshots]
                  .sort((a, b) => b.createdAt - a.createdAt)
                  .map((snapshot) => (
                    <tr key={snapshot.id} className="border-t border-slate-200">
                      <td className="truncate px-4 py-2.5 font-medium text-slate-800">{snapshot.name}</td>
                      <td className="px-4 py-2.5">
                        <code className="font-mono text-xs text-slate-500" title={snapshot.hash}>
                          {shortHash(snapshot.hash)}
                        </code>
                      </td>
                      <td className="truncate px-4 py-2.5 text-slate-600">{snapshot.message || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">
                        {formatTime(snapshot.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="rounded p-1.5 text-slate-500 transition hover:bg-slate-100"
                            title="重命名"
                            onClick={() => void rename(snapshot)}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="rounded p-1.5 text-red-500 transition hover:bg-red-50"
                            title="删除"
                            onClick={() => void remove(snapshot)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
