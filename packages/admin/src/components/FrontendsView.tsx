import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LayoutGrid, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { dataApi, errorText } from '../api.ts';
import type { PlatformRecord } from '../types.ts';
import { Modal, btn, btnDanger, btnPrimary, cx, inputCls } from '../ui.tsx';
import { PreviewOverlay } from './PreviewOverlay.tsx';

interface FrontendDraft {
  id?: string;
  key: string;
  title: string;
}

interface FrontendsViewProps {
  appKey: string;
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function FrontendsView({ appKey, records, reload, notify }: FrontendsViewProps) {
  const navigate = useNavigate();
  const frontends = useMemo(
    () =>
      records
        .filter((rec) => rec.type === 'frontend' && rec.appKey === appKey)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [records, appKey],
  );
  const [draft, setDraft] = useState<FrontendDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const pageCount = (name: string) =>
    records.filter((rec) => rec.type === 'page' && rec.appKey === appKey && rec.frontend === name).length;

  const saveFrontend = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const payload: {
        id?: string;
        type: 'frontend';
        appKey: string;
        name: string;
        config: { title: string };
        code: string;
      } = {
        type: 'frontend',
        appKey,
        name: draft.key.trim(),
        config: { title: draft.title.trim() },
        code: '',
      };
      if (draft.id) payload.id = draft.id;
      const rec = await dataApi.save(payload);
      const wasCreate = !draft.id;
      await reload();
      setDraft(null);
      if (wasCreate) {
        navigate(`/apps/${encodeURIComponent(appKey)}/frontends/${encodeURIComponent(rec.name)}/pages`);
        notify('已创建');
      } else {
        notify('已保存');
      }
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const removeFrontend = async (frontend: PlatformRecord) => {
    if (
      !window.confirm(
        `确定删除前端应用「${frontend.name}」吗？其下的 ${pageCount(frontend.name)} 个页面也会被删除。`,
      )
    ) {
      return;
    }
    try {
      await dataApi.remove(frontend.id);
      await reload();
      notify('已删除前端应用');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  const enterPages = (frontend: PlatformRecord) => {
    navigate(`/apps/${encodeURIComponent(appKey)}/frontends/${encodeURIComponent(frontend.name)}/pages`);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
        <h1 className="text-base font-semibold text-slate-800">前端应用</h1>
        <button type="button" className={btnPrimary} onClick={() => setDraft({ key: '', title: '' })}>
          <Plus size={14} /> 新建前端应用
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {frontends.length === 0 ? (
          <p className="text-sm text-slate-400">暂无前端应用</p>
        ) : (
          <div className="mx-auto grid w-full max-w-4xl grid-cols-1 gap-3 sm:grid-cols-2">
            {frontends.map((frontend) => (
              <div key={frontend.id} className="flex flex-col rounded-xl border border-slate-200 bg-white p-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <LayoutGrid size={15} className="shrink-0 text-slate-400" />
                    <span className="truncate font-mono text-base font-semibold text-slate-900">
                      {frontend.name}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-sm text-slate-500">
                    {String(frontend.config?.title ?? '') || '—'}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">{pageCount(frontend.name)} 个页面</div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={cx(btnPrimary, 'px-2.5 py-1 text-xs')}
                    onClick={() => enterPages(frontend)}
                  >
                    页面管理
                  </button>
                  <button
                    type="button"
                    className={cx(btn, 'px-2.5 py-1 text-xs')}
                    onClick={() =>
                      setPreviewUrl(
                        `/__preview/${encodeURIComponent(appKey)}/${encodeURIComponent(frontend.name)}/`,
                      )
                    }
                  >
                    <Play size={13} /> 预览
                  </button>
                  <button
                    type="button"
                    className={cx(btn, 'px-2.5 py-1 text-xs')}
                    onClick={() =>
                      setDraft({
                        id: frontend.id,
                        key: frontend.name,
                        title: String(frontend.config?.title ?? ''),
                      })
                    }
                  >
                    <Pencil size={13} /> 编辑
                  </button>
                  <button
                    type="button"
                    className={cx(btnDanger, 'px-2.5 py-1 text-xs')}
                    onClick={() => void removeFrontend(frontend)}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {draft ? (
        <Modal title={draft.id ? '编辑前端应用' : '新建前端应用'} onClose={() => setDraft(null)}>
          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-slate-700">标识</span>
              <input
                autoFocus
                className={cx(inputCls, 'font-mono')}
                value={draft.key}
                spellCheck={false}
                placeholder="例如 web 或 admin"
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
            <button
              type="button"
              className={btnPrimary}
              disabled={saving}
              onClick={() => void saveFrontend()}
            >
              {draft.id ? '保存' : '创建'}
            </button>
          </div>
        </Modal>
      ) : null}

      {previewUrl ? <PreviewOverlay url={previewUrl} onClose={() => setPreviewUrl(null)} /> : null}
    </div>
  );
}
