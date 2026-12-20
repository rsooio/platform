import Editor from '@monaco-editor/react';
import '../monaco.ts';

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language?: 'javascript' | 'json';
  path: string;
  className?: string;
}

export function CodeEditor({ value, onChange, language = 'javascript', path, className }: CodeEditorProps) {
  return (
    <div className={className ?? 'h-80 overflow-hidden rounded-lg border border-slate-200'}>
      <Editor
        value={value}
        onChange={(next) => onChange(next ?? '')}
        language={language}
        path={path}
        theme="vs-dark"
        height="100%"
        loading={<div className="p-4 text-xs text-slate-400">编辑器加载中…</div>}
        options={{
          minimap: { enabled: false },
          fontSize: 13,
          lineHeight: 20,
          tabSize: 2,
          scrollBeyondLastLine: false,
          automaticLayout: true,
          fixedOverflowWidgets: true,
          wordWrap: 'on',
          padding: { top: 10 },
          scrollbar: { alwaysConsumeMouseWheel: false },
        }}
      />
    </div>
  );
}
