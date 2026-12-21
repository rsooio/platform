import { useEffect, useRef } from 'react';

export interface EditorReveal {
  line: number;
  column?: number;
  token: string;
}

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language?: 'javascript' | 'typescript' | 'json';
  path: string;
  className?: string;
  reveal?: EditorReveal | null;
}

/** 动态后台不加载 Monaco，使用原生 textarea 作为轻量编辑器。 */
export function CodeEditor({ value, onChange, language = 'javascript', className }: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.tabSize = '2';
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const target = event.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const next = value.slice(0, start) + '  ' + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      target.selectionStart = target.selectionEnd = start + 2;
    });
  };

  return (
    <div className={className ?? 'h-full'}>
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        lang={language === 'json' ? 'json' : 'typescript'}
        className="h-full w-full resize-none bg-white p-3 font-mono text-[13px] leading-5 text-slate-800 outline-none"
      />
    </div>
  );
}
