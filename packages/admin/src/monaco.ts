import * as monaco from 'monaco-editor';
import type { IDisposable } from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import { loader } from '@monaco-editor/react';
import { PLATFORM_TYPES } from './platformTypes.ts';

(globalThis as any).MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    if (label === 'typescript' || label === 'javascript') return new tsWorker();
    if (label === 'json') return new jsonWorker();
    return new editorWorker();
  },
};

// 共享代码文件虚拟根路径：file:///platform/<共享文件路径>
const PLATFORM_ROOT = 'file:///platform';
const TYPES_PATH = `${PLATFORM_ROOT}/__types__/platform.d.ts`;

const compilerOptions = {
  allowJs: true,
  checkJs: false,
  allowNonTsExtensions: true,
  allowImportingTsExtensions: true,
  jsx: monaco.typescript.JsxEmit.ReactJSX,
  target: monaco.typescript.ScriptTarget.ESNext,
  module: monaco.typescript.ModuleKind.ESNext,
  moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
  baseUrl: PLATFORM_ROOT,
  noUnusedLocals: false,
  noUnusedParameters: false,
};
const diagnosticsOptions = { noSemanticValidation: false, noSyntaxValidation: false };

monaco.typescript.typescriptDefaults.setCompilerOptions(compilerOptions);
monaco.typescript.typescriptDefaults.setDiagnosticsOptions(diagnosticsOptions);
monaco.typescript.javascriptDefaults.setCompilerOptions(compilerOptions);
monaco.typescript.javascriptDefaults.setDiagnosticsOptions(diagnosticsOptions);

monaco.typescript.typescriptDefaults.addExtraLib(PLATFORM_TYPES, TYPES_PATH);
monaco.typescript.javascriptDefaults.addExtraLib(PLATFORM_TYPES, TYPES_PATH);

loader.config({ monaco });

interface SharedLib {
  code: string;
  disposables: IDisposable[];
}

const sharedLibs = new Map<string, SharedLib>();

/**
 * 将共享代码（module 记录）同步为 TypeScript 虚拟文件，供编辑器的模块解析与类型提示使用。
 * 路径为 file:///platform/<文件路径>；共享文件之间的相对导入与根路径导入都能解析。
 */
export function syncSharedModules(files: Array<{ name: string; code: string }>): void {
  const wanted = new Map(files.map((file) => [file.name, file.code]));
  for (const [name, lib] of [...sharedLibs]) {
    if (!wanted.has(name)) {
      for (const disposable of lib.disposables) disposable.dispose();
      sharedLibs.delete(name);
    }
  }
  for (const [name, code] of wanted) {
    const existing = sharedLibs.get(name);
    if (existing) {
      if (existing.code === code) continue;
      for (const disposable of existing.disposables) disposable.dispose();
      sharedLibs.delete(name);
    }
    const path = `${PLATFORM_ROOT}/${name}`;
    const disposables = [
      monaco.typescript.typescriptDefaults.addExtraLib(code, path),
      monaco.typescript.javascriptDefaults.addExtraLib(code, path),
    ];
    sharedLibs.set(name, { code, disposables });
  }
}


export interface DefinitionTarget {
  path: string;
  line?: number;
  column?: number;
}

let definitionNavigator: ((target: DefinitionTarget) => boolean) | null = null;

/** 由后台路由层注册：把编辑器内的跨文件跳转（转到定义）映射到 admin 路由 */
export function setDefinitionNavigator(handler: ((target: DefinitionTarget) => boolean) | null): void {
  definitionNavigator = handler;
}

monaco.editor.registerEditorOpener({
  openCodeEditor(_source, resource, selectionOrPosition) {
    if (resource.scheme !== 'file') return false;
    const rawPath = resource.path;
    if (!rawPath.startsWith('/platform/')) return false;
    const path = rawPath.slice('/platform/'.length);
    if (!definitionNavigator) return false;
    let line: number | undefined;
    let column: number | undefined;
    if (selectionOrPosition) {
      if ('startLineNumber' in selectionOrPosition) {
        line = selectionOrPosition.startLineNumber;
        column = selectionOrPosition.startColumn;
      } else if ('lineNumber' in selectionOrPosition) {
        line = selectionOrPosition.lineNumber;
        column = selectionOrPosition.column;
      }
    }
    return definitionNavigator({ path, line, column });
  },
});
