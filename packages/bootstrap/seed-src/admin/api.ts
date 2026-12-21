import type {
  DeployConfig,
  JobState,
  PlatformCodeFile,
  PlatformRecord,
  PlatformSnapshotInfo,
  RecordDraft,
  Row,
  RunResult,
  RuntimeInfo,
  SnapshotMeta,
} from './types.ts';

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

function exec(body: Record<string, unknown>): Promise<RunResult> {
  return request<RunResult>('/exec', { method: 'POST', body });
}

export const runApi = {
  run: (file: string, handler: string, ctx: Record<string, unknown>, appKey?: string) =>
    exec({ kind: 'module', file, handler, ctx, ...(appKey ? { appKey } : {}) }),
  runRecord: (recordId: string, ctx: Record<string, unknown>) =>
    exec({ kind: 'endpoint', recordId, ctx }),
  crons: async (): Promise<JobState[]> => (await request<{ jobs: JobState[] }>('/crons')).jobs,
  runCron: (id: string) => exec({ kind: 'cron', recordId: id, ctx: {} }),
};

export const snapshotApi = {
  list: () => request<{ snapshots: SnapshotMeta[]; workingRoot: string }>('/snapshots'),
  create: (input: { name?: string; message?: string }) =>
    request<{ snapshot: SnapshotMeta }>('/snapshots', { method: 'POST', body: input }),
  rename: (id: string, name: string) =>
    request<{ snapshot: SnapshotMeta }>(`/snapshots/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name } }),
  remove: (id: string) => request<{ ok: true }>(`/snapshots/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export const runtimeApi = {
  list: async (filter: { kind?: string; appKey?: string } = {}): Promise<RuntimeInfo[]> => {
    const params = new URLSearchParams();
    if (filter.kind) params.set('kind', filter.kind);
    if (filter.appKey) params.set('appKey', filter.appKey);
    const query = params.toString();
    return (await request<{ runtimes: RuntimeInfo[] }>(`/runtimes${query ? `?${query}` : ''}`)).runtimes;
  },
};

export const deployApi = {
  get: (appKey: string, params: { platformUrl?: string; runtimeUrl?: string } = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    const suffix = query.toString();
    return request<DeployConfig>(`/deploy/${encodeURIComponent(appKey)}${suffix ? `?${suffix}` : ''}`);
  },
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

export const selfCodeApi = {
  list: () =>
    request<{ files: PlatformCodeFile[]; snapshot: PlatformSnapshotInfo }>('/self-code'),
  save: (name: string, code: string) =>
    request<{ record: PlatformCodeFile; snapshot: PlatformSnapshotInfo }>('/self-code', {
      method: 'POST',
      body: { name, code },
    }),
  rebuild: () =>
    request<{ snapshot: PlatformSnapshotInfo }>('/self-code/rebuild', { method: 'POST' }),
};
