import { transform } from 'esbuild';

export interface CompileResult {
  code: string;
  error?: string;
}

const cache = new Map<string, { version: number | string; result: CompileResult }>();

export async function compileClientCode(name: string, code: string, version: number | string): Promise<CompileResult> {
  const hit = cache.get(name);
  if (hit && hit.version === version) return hit.result;

  let result: CompileResult;
  try {
    const out = await transform(code, {
      loader: 'jsx',
      format: 'cjs',
      jsx: 'automatic',
      target: 'es2020',
      sourcefile: name,
      logLevel: 'silent',
    });
    result = { code: out.code };
  } catch (err: any) {
    const messages: string[] = Array.isArray(err?.errors) && err.errors.length
      ? err.errors.map((e: any) => {
          const loc = e?.location ? `（第 ${e.location.line} 行，第 ${e.location.column + 1} 列）` : '';
          return `${e?.text ?? '编译错误'}${loc}`;
        })
      : [err?.message || String(err)];
    result = { code: '', error: messages.join('；') };
  }
  cache.set(name, { version, result });
  return result;
}
