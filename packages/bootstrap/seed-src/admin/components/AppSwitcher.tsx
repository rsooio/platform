import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronDown, Pencil, Plus } from 'lucide-react';
import { dataApi, errorText } from '../api.ts';
import type { PlatformRecord } from '../types.ts';
import { Modal, btn, btnPrimary, cx, inputCls } from '../ui.tsx';

interface AppDraft {
  id?: string;
  key: string;
  title: string;
  dependencies: string[];
}

export function appDefaultPath(app: PlatformRecord): string {
  return `/apps/${encodeURIComponent(app.name)}/endpoints`;
}

interface AppSwitcherProps {
  apps: PlatformRecord[];
  activeAppKey: string | null;
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
}

export function AppSwitcher({ apps, activeAppKey, reload, notify }: AppSwitcherProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AppDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const activeApp = activeAppKey ? apps.find((app) => app.name === activeAppKey) ?? null : null;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const switchApp = (key: string) => {
    setOpen(false);
    const target = apps.find((app) => app.name === key);
    if (!target) return;
    navigate(appDefaultPath(target));
  };

  const openCreate = () => {
    setOpen(false);
    setDraft({ key: '', title: '', dependencies: [] });
  };

  const openEdit = () => {
    setOpen(false);
    if (!activeApp) return;
    setDraft({
      id: activeApp.id,
      key: activeApp.name,
      title: String(activeApp.config?.title ?? ''),
      dependencies: Array.isArray(activeApp.config?.dependencies) ? [...activeApp.config.dependencies] : [],
    });
  };

  const eligibleDeps = useMemo(() => {
    if (!draft) return [];
    return apps
      .filter((app) => app.id !== draft.id)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [apps, draft]);

  const toggleDep = (name: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      dependencies: draft.dependencies.includes(name)
        ? draft.dependencies.filter((dep) => dep !== name)
        : [...draft.dependencies, name],
    });
  };

  const saveApp = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const eligibleNames = new Set(eligibleDeps.map((app) => app.name));
      const payload = {
        ...(draft.id ? { id: draft.id } : {}),
        type: 'app' as const,
        name: draft.key.trim(),
        config: {
          title: draft.title.trim(),
          dependencies: draft.dependencies.filter((dep) => eligibleNames.has(dep)),
        },
        code: '',
      };
      const wasCreate = !draft.id;
      const rec = await dataApi.save(payload);
      const oldName = !wasCreate && activeApp && draft.id === activeApp.id ? activeApp.name : null;
      await reload();
      setDraft(null);
      if (wasCreate) {
        navigate(appDefaultPath(rec));
        notify('已创建');
      } else {
        if (oldName && oldName !== rec.name) {
          const namePattern = new RegExp(`/apps/${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`);
          if (namePattern.test(location.pathname)) {
            navigate(location.pathname.replace(namePattern, `/apps/${encodeURIComponent(rec.name)}/`) + location.search, {
              replace: true,
            });
          }
        }
        notify('已保存');
      }
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex max-w-60 items-center gap-2 rounded-md px-2 py-1.5 text-sm transition hover:bg-slate-100"
        title="切换应用"
      >
        {activeApp ? (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-blue-600 text-xs font-semibold uppercase text-white">
              {activeApp.name.slice(0, 1)}
            </span>
            <span className="min-w-0 truncate font-medium text-slate-800">
              {String(activeApp.config?.title ?? '') || activeApp.name}
            </span>
          </>
        ) : (
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-200 text-slate-500">
            <Plus size={14} />
          </span>
        )}
        <ChevronDown size={14} className="shrink-0 text-slate-400" />
      </button>

      {open ? (
        <div className="absolute left-0 top-full z-40 mt-1 w-72 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
          <div className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-slate-400">切换应用</div>
          <div className="max-h-72 overflow-y-auto">
            {apps.length === 0 ? (
              <div className="px-2 py-2 text-sm text-slate-400">暂无应用</div>
            ) : (
              apps.map((app) => {
                const active = app.name === activeAppKey;
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => switchApp(app.name)}
                    className={cx(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition',
                      active ? 'bg-blue-50' : 'hover:bg-slate-100',
                    )}
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-200 text-xs font-semibold uppercase text-slate-600">
                      {app.name.slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-800">
                        {String(app.config?.title ?? '') || app.name}
                      </span>
                      <span className="block truncate font-mono text-xs text-slate-400">{app.name}</span>
                    </span>
                    {active ? <Check size={15} className="shrink-0 text-blue-600" /> : null}
                  </button>
                );
              })
            )}
          </div>
          <div className="my-1 h-px bg-slate-200" />
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-100"
            onClick={openCreate}
          >
            <Plus size={15} /> 新建应用
          </button>
          <button
            type="button"
            disabled={!activeApp}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={openEdit}
          >
            <Pencil size={15} /> 编辑当前应用
          </button>
        </div>
      ) : null}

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
                placeholder="例如 shop 或 shop-api"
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
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-slate-700">依赖的应用</span>
              {eligibleDeps.length === 0 ? (
                <span className="text-xs text-slate-400">暂无可依赖的应用</span>
              ) : (
                <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                  {eligibleDeps.map((app) => (
                    <label key={app.id} className="flex items-center gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-blue-600"
                        checked={draft.dependencies.includes(app.name)}
                        onChange={() => toggleDep(app.name)}
                      />
                      <span className="font-mono text-xs">{app.name}</span>
                      <span className="truncate text-xs text-slate-400">
                        {String(app.config?.title ?? '')}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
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
    </div>
  );
}
