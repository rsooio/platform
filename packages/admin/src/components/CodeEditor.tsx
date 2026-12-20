import { useEffect, useRef } from 'react';
import Editor from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import '../monaco.ts';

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

export function CodeEditor({
  value,
  onChange,
  language = 'javascript',
  path,
  className,
  reveal = null,
}: CodeEditorProps) {
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const revealRef = useRef<EditorReveal | null>(reveal);
  revealRef.current = reveal;

  const applyReveal = (editor: Monaco.editor.IStandaloneCodeEditor) => {
    const target = revealRef.current;
    if (!target) return;
    const model = editor.getModel();
    if (!model) return;
    const lineNumber = Math.min(Math.max(1, target.line), model.getLineCount());
    const maxColumn = model.getLineMaxColumn(lineNumber);
    const column = Math.min(Math.max(1, target.column ?? 1), maxColumn);
    editor.setPosition({ lineNumber, column });
    editor.revealLineInCenter(lineNumber);
    editor.focus();
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (editorRef.current) applyReveal(editorRef.current);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.token, path]);

  return (
    <div className={className ?? 'h-full'}>
      <Editor
        value={value}
        onChange={(next) => onChange(next ?? '')}
        language={language}
        path={path}
        theme="vs"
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
        onMount={(editor) => {
          editorRef.current = editor;
          window.setTimeout(() => applyReveal(editor), 0);
        }}
      />
    </div>
  );
}
