export interface ApiOptions {
  method?: string;
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
}

let apiBase = '';

/** 预览运行时设置预览接口前缀（如 /__platform/preview/<appKey>）；页面代码无需感知 */
export function setApiBase(base: string): void {
  apiBase = base.replace(/\/+$/, '');
}

export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const target = /^https?:\/\//i.test(path) ? path : `${apiBase}${path.startsWith('/') ? path : `/${path}`}`;
  const url = new URL(target, window.location.origin);
  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
  }
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  const init: RequestInit = { method: options.method || 'GET', headers };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const res = await fetch(url, init);
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const message = data && typeof data === 'object' && typeof data.error === 'string'
      ? data.error
      : `请求失败 (${res.status})`;
    const error = new Error(message) as Error & { status?: number; data?: unknown };
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data as T;
}
