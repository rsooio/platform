import type { JobState, PlatformRecord, RecordDraft, Row, RunResult } from './types.ts';

const BASE = '/__platform';

export async function request<T = any>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const init: RequestInit = { method: options.method || 'GET', headers: {} };
  if (options.body !== undefined) {
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(BASE + path, init);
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
    throw new Error((data && typeof data === 'object' && data.error) || `请求失败 (${res.status})`);
  }
  return data as T;
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const dataApi = {
  list: async (): Promise<PlatformRecord[]> => (await request<{ records: PlatformRecord[] }>('/data')).records,
  save: async (input: RecordDraft): Promise<PlatformRecord> =>
    (await request<{ record: PlatformRecord }>('/data', { method: 'POST', body: input })).record,
  remove: (id: string) => request<{ ok: true }>(`/data/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export const runApi = {
  run: (file: string, handler: string, ctx: Record<string, unknown>, appKey?: string) =>
    request<RunResult>('/run', { method: 'POST', body: { file, handler, ctx, ...(appKey ? { appKey } : {}) } }),
  runRecord: (recordId: string, ctx: Record<string, unknown>) =>
    request<RunResult>('/run', { method: 'POST', body: { recordId, ctx } }),
  crons: async (): Promise<JobState[]> => (await request<{ jobs: JobState[] }>('/crons')).jobs,
  runCron: (id: string) => request<RunResult>(`/crons/${encodeURIComponent(id)}/run`, { method: 'POST', body: {} }),
};

export const dbApi = {
  rows: (appKey: string, model: string) =>
    request<{ model: PlatformRecord; rows: Row[] }>(
      `/db/${encodeURIComponent(appKey)}/${encodeURIComponent(model)}/rows`,
    ),
  saveRow: (appKey: string, model: string, payload: Record<string, unknown>) =>
    request<{ row: Row }>(`/db/${encodeURIComponent(appKey)}/${encodeURIComponent(model)}/rows`, {
      method: 'POST',
      body: payload,
    }),
  removeRow: (appKey: string, model: string, id: string) =>
    request<{ ok: true }>(
      `/db/${encodeURIComponent(appKey)}/${encodeURIComponent(model)}/rows/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
};
