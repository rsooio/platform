import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pencil, Play, Plus } from 'lucide-react';
import { dataApi, errorText } from '../api.ts';
import type { PlatformRecord } from '../types.ts';
import { Modal, btn, btnPrimary, cx, inputCls } from '../ui.tsx';
import { PreviewOverlay } from './PreviewOverlay.tsx';

interface AppDraft {
  id?: string;
  key: string;
  title: string;
}

interface AppsViewProps {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function AppsView({ records, reload, notify }: AppsViewProps) {
  const navigate = useNavigate();
  const apps = useMemo(
    () => records.filter((rec) => rec.type === 'app').sort((a, b) => a.name.localeCompare(b.name)),
    [records],
  );
  const [draft, setDraft] = useState<AppDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const saveApp = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const payload: { id?: string; type: 'app'; name: string; config: { title: string }; code: string } = {
        type: 'app',
        name: draft.key.trim(),
        config: { title: draft.title.trim() },
        code: '',
      };
      if (draft.id) payload.id = draft.id;
      await dataApi.save(payload);
      await reload();
      setDraft(null);
      notify(draft.id ? '已保存' : '已创建');
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const previewApp = (app: PlatformRecord) => {
    const pages = records
      .filter((rec) => rec.type === 'page' && rec.appKey === app.name)
      .sort((a, b) => a.name.localeCompare(b.name));
    const home = pages.find((page) => page.config.route === '/') ?? pages[0];
    const route = home ? String(home.config.route ?? '/') : '/';
    setPreviewUrl(`/__preview/${app.name}${route}`);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
        <h1 className="text-base font-semibold text-slate-800">应用</h1>
        <button type="button" className={btnPrimary} onClick={() => setDraft({ key: '', title: '' })}>
          <Plus size={14} /> 新建应用
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {apps.length === 0 ? (
          <p className="text-sm text-slate-400">暂无应用</p>
        ) : (
          <div className="mx-auto grid w-full max-w-4xl grid-cols-1 gap-3 sm:grid-cols-2">
            {apps.map((app) => (
              <div key={app.id} className="flex flex-col rounded-xl border border-slate-200 bg-white p-4">
                <div className="min-w-0">
                  <div className="truncate font-mono text-base font-semibold text-slate-900">{app.name}</div>
                  <div className="mt-0.5 truncate text-sm text-slate-500">
                    {String(app.config.title ?? '') || '—'}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={cx(btnPrimary, 'px-2.5 py-1 text-xs')}
                    onClick={() => navigate(`/apps/${encodeURIComponent(app.name)}/pages`)}
                  >
                    进入
                  </button>
                  <button
                    type="button"
                    className={cx(btn, 'px-2.5 py-1 text-xs')}
                    onClick={() => previewApp(app)}
                  >
                    <Play size={13} /> 预览
                  </button>
                  <button
                    type="button"
                    className={cx(btn, 'px-2.5 py-1 text-xs')}
                    onClick={() =>
                      setDraft({ id: app.id, key: app.name, title: String(app.config.title ?? '') })
                    }
                  >
                    <Pencil size={13} /> 编辑
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {draft ? (
        <Modal title={draft.id ? '编辑应用' : '新建应用'} onClose={() => setDraft(null)}>
          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-slate-700">应用标识（appKey）</span>
              <input
                autoFocus
                className={cx(inputCls, 'font-mono')}
                value={draft.key}
                spellCheck={false}
                placeholder="例如 demo 或 shop"
                onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-slate-700">标题</span>
              <input
                className={inputCls}
                value={draft.title}
                placeholder="显示名称"
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className={btn} onClick={() => setDraft(null)}>
              取消
            </button>
            <button type="button" className={btnPrimary} disabled={saving} onClick={() => void saveApp()}>
              {draft.id ? '保存' : '创建'}
            </button>
          </div>
        </Modal>
      ) : null}

      {previewUrl ? <PreviewOverlay url={previewUrl} onClose={() => setPreviewUrl(null)} /> : null}
    </div>
  );
}
