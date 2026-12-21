import { useState } from 'react';
import { AlertTriangle, Save, X } from 'lucide-react';
import { CodeEditor } from './CodeEditor.tsx';
import { btn, btnPrimary } from '../ui.tsx';

interface DangerScriptModalProps {
  title: string;
  description: string;
  code: string;
  language?: 'typescript' | 'javascript' | 'json';
  path: string;
  onSave: (code: string) => Promise<void>;
  onClose: () => void;
}

export function DangerScriptModal({
  title,
  description,
  code,
  language = 'typescript',
  path,
  onSave,
  onClose,
}: DangerScriptModalProps) {
  const [value, setValue] = useState(code);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave(value);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-amber-300 bg-white shadow-xl">
        <div className="flex items-start gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-amber-900">{title}</h3>
            </div>
            <p className="mt-1 text-xs leading-5 text-amber-800">{description}</p>
            <p className="mt-1 text-xs font-medium leading-5 text-amber-900">
              警告：此脚本会直接参与应用组装与运行，修改错误可能导致应用无法正常工作。
            </p>
          </div>
          <button
            type="button"
            className="rounded p-1 text-amber-700 transition hover:bg-amber-100"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 ring-1 ring-inset ring-amber-100">
          <CodeEditor
            value={value}
            onChange={setValue}
            language={language}
            path={path}
            className="h-full"
          />
        </div>
        {error ? (
          <div className="border-t border-red-200 bg-red-50 px-4 py-2 text-xs text-red-600">{error}</div>
        ) : null}
        <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <button type="button" className={btn} onClick={onClose}>
            取消
          </button>
          <button type="button" className={btnPrimary} disabled={saving} onClick={() => void save()}>
            <Save size={14} /> 保存
          </button>
        </div>
      </div>
    </div>
  );
}
