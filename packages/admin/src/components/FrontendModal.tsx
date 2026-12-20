import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { dataApi, errorText } from '../api.ts';
import type { PlatformRecord } from '../types.ts';
import { Modal, btn, btnDanger, btnPrimary, cx, inputCls } from '../ui.tsx';

interface FrontendModalProps {
  appKey: string;
  frontend: PlatformRecord | null;
  onClose: () => void;
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function FrontendModal({ appKey, frontend, onClose, reload, notify }: FrontendModalProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [key, setKey] = useState(frontend?.name ?? '');
  const [title, setTitle] = useState(String(frontend?.config?.title ?? ''));
  const [saving, setSaving] = useState(false);
  const isCreate = !frontend;

  const escapeRe = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const save = async () => {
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
        name: key.trim(),
        config: { title: title.trim() },
        code: '',
      };
      if (frontend) payload.id = frontend.id;
      const rec = await dataApi.save(payload);
      await reload();
      notify(isCreate ? '已创建' : '已保存');
      if (isCreate) {
        navigate(`/apps/${encodeURIComponent(appKey)}/frontends/${encodeURIComponent(rec.name)}/pages`);
      } else if (frontend && frontend.name !== rec.name) {
        const pattern = new RegExp(
          `/apps/${encodeURIComponent(appKey)}/frontends/${escapeRe(frontend.name)}(?=/|$)`,
        );
        if (pattern.test(location.pathname)) {
          navigate(
            location.pathname.replace(
              pattern,
              `/apps/${encodeURIComponent(appKey)}/frontends/${encodeURIComponent(rec.name)}`,
            ) + location.search,
            { replace: true },
          );
        }
      }
      onClose();
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!frontend) return;
    if (!window.confirm(`确定删除前端应用「${frontend.name}」吗？其下的页面也会被删除。`)) return;
    try {
      await dataApi.remove(frontend.id);
      await reload();
      const pattern = new RegExp(
        `/apps/${encodeURIComponent(appKey)}/frontends/${escapeRe(frontend.name)}(?=/|$)`,
      );
      if (pattern.test(location.pathname)) {
        navigate(`/apps/${encodeURIComponent(appKey)}/endpoints`);
      }
      notify('已删除前端应用');
      onClose();
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };

  return (
    <Modal title={isCreate ? '新建前端应用' : '编辑前端应用'} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-slate-700">标识</span>
          <input
            autoFocus
            className={cx(inputCls, 'font-mono')}
            value={key}
            spellCheck={false}
            placeholder="例如 web 或 admin"
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-slate-700">标题</span>
          <input
            className={inputCls}
            value={title}
            placeholder="显示名称"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
      </div>
      <div className="mt-5 flex items-center justify-between gap-2">
        {frontend ? (
          <button type="button" className={btnDanger} onClick={() => void remove()}>
            <Trash2 size={14} /> 删除
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" className={btn} onClick={onClose}>
            取消
          </button>
          <button type="button" className={btnPrimary} disabled={saving} onClick={() => void save()}>
            {isCreate ? '创建' : '保存'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
