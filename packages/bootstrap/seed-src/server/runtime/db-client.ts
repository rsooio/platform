import { SyncHttp } from './sync-http.ts';

function apiError(status: number, text: string): Error {
  let message = `请求失败 (${status})`;
  try {
    const data = JSON.parse(text);
    if (data && typeof data.error === 'string') message = data.error;
  } catch {
    // ignore
  }
  return Object.assign(new Error(message), { status });
}

export interface RuntimeCollection {
  list(): any[];
  get(id: string): any | null;
  create(input: any): any;
  update(id: string, patch: any): any;
  remove(id: string): boolean;
  count(): number;
}

export class DbClient {
  private http: SyncHttp;

  constructor(platformUrl: string) {
    this.http = new SyncHttp(platformUrl);
  }

  private call(method: string, path: string, body?: unknown): any {
    const res = this.http.request(method, path, body);
    if (res.status >= 400) throw apiError(res.status, res.text);
    if (!res.text) return null;
    try {
      return JSON.parse(res.text);
    } catch {
      return res.text;
    }
  }

  api(appKey: string, models: string[]): { model: (name: string) => RuntimeCollection; models: () => string[] } {
    const base = `/__data/${encodeURIComponent(appKey)}`;
    return {
      models: () => [...models],
      model: (name: string) => ({
        list: () => this.call('GET', `${base}/${encodeURIComponent(name)}`).rows ?? [],
        get: (id: string) => {
          const res = this.http.request('GET', `${base}/${encodeURIComponent(name)}/${encodeURIComponent(id)}`);
          if (res.status === 404) return null;
          if (res.status >= 400) throw apiError(res.status, res.text);
          return JSON.parse(res.text).row;
        },
        create: (input: any) => this.call('POST', `${base}/${encodeURIComponent(name)}`, input).row,
        update: (id: string, patch: any) =>
          this.call('PATCH', `${base}/${encodeURIComponent(name)}/${encodeURIComponent(id)}`, patch).row,
        remove: (id: string) => {
          const res = this.http.request(
            'DELETE',
            `${base}/${encodeURIComponent(name)}/${encodeURIComponent(id)}`,
          );
          if (res.status === 404) return false;
          if (res.status >= 400) throw apiError(res.status, res.text);
          return true;
        },
        count: () => (this.call('GET', `${base}/${encodeURIComponent(name)}`).rows ?? []).length,
      }),
    };
  }

  close(): void {
    this.http.close();
  }
}
