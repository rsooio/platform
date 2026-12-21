import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileCode2 } from 'lucide-react';
import { PLATFORM_TYPES } from '../platformTypes.ts';
import { cx } from '../ui.tsx';

const LINES = PLATFORM_TYPES.split('\n');

export function TypesView() {
  const [searchParams] = useSearchParams();
  const line = Number(searchParams.get('line')) || null;

  useEffect(() => {
    if (!line) return;
    document.getElementById(`type-line-${line}`)?.scrollIntoView({ block: 'center' });
  }, [line]);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
        <span className="inline-flex items-center gap-1 rounded bg-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-600">
          <FileCode2 size={11} /> 类型声明
        </span>
        <span className="font-mono text-sm font-semibold text-slate-900">platform.d.ts</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto font-mono text-[13px] leading-5">
        {LINES.map((text, index) => {
          const number = index + 1;
          return (
            <div
              key={number}
              id={`type-line-${number}`}
              className={cx('flex whitespace-pre', number === line && 'bg-amber-50')}
            >
              <span className="w-12 shrink-0 select-none pr-3 text-right text-slate-300">{number}</span>
              <span className="whitespace-pre text-slate-800">{text || ' '}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
