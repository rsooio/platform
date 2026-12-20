import { PlatformError, errorMessage, toJsonSafe } from './types.ts';
import type { Store } from './store.ts';
import type { Db } from './db.ts';
import type { ModuleSystem } from './modules.ts';

export interface JobState {
  id: string;
  name: string;
  schedule: string;
  enabled: boolean;
  running: boolean;
  lastRun?: string;
  lastResult?: unknown;
  lastError?: string;
  durationMs?: number;
}

export interface RunResult {
  ok: boolean;
  skipped?: boolean;
  result?: unknown;
  error?: string;
  durationMs: number;
}

interface RunState {
  running: boolean;
  lastRun?: string;
  lastResult?: unknown;
  lastError?: string;
  durationMs?: number;
}

/**
 * 定时任务只作为配置存在，由外部运行时调度；
 * 这里只为后台「立即运行」提供单次执行与最近一次运行状态，不做自动调度。
 */
export class CronRunner {
  private store: Store;
  private modules: ModuleSystem;
  private db: Db;
  private states = new Map<string, RunState>();

  constructor(store: Store, modules: ModuleSystem, db: Db) {
    this.store = store;
    this.modules = modules;
    this.db = db;
  }

  list(): JobState[] {
    return this.store.list('cron').map((rec) => {
      const state = this.states.get(rec.id) ?? { running: false };
      return {
        id: rec.id,
        name: rec.name,
        schedule: String(rec.config?.schedule ?? ''),
        enabled: rec.config?.enabled !== false,
        running: state.running,
        ...(state.lastRun !== undefined ? { lastRun: state.lastRun } : {}),
        ...(state.lastResult !== undefined ? { lastResult: state.lastResult } : {}),
        ...(state.lastError !== undefined ? { lastError: state.lastError } : {}),
        ...(state.durationMs !== undefined ? { durationMs: state.durationMs } : {}),
      };
    });
  }

  async runNow(id: string): Promise<RunResult> {
    const rec = this.store.get(id);
    if (!rec || rec.type !== 'cron') throw new PlatformError(404, '定时任务不存在');
    let state = this.states.get(id);
    if (!state) {
      state = { running: false };
      this.states.set(id, state);
    }
    if (state.running) throw new PlatformError(409, '任务正在运行');

    state.running = true;
    const startedAt = Date.now();
    const result: RunResult = { ok: false, durationMs: 0 };
    try {
      const ctx = {
        trigger: 'manual',
        job: { id: rec.id, name: rec.name, schedule: String(rec.config?.schedule ?? '') },
        method: 'CRON',
        path: '',
        params: {},
        query: {},
        headers: {},
        db: this.db.api(rec.appKey || ''),
        log: (...args: unknown[]) => console.log(`[cron:${rec.name}]`, ...args),
      };
      const value = await this.modules.createSession(rec.appKey).invokeCode(rec.code, ctx, rec.name);
      state.lastRun = new Date().toISOString();
      state.lastResult = toJsonSafe(value);
      state.lastError = undefined;
      result.ok = true;
      result.result = state.lastResult;
    } catch (err) {
      const message = errorMessage(err);
      state.lastRun = new Date().toISOString();
      state.lastResult = undefined;
      state.lastError = message;
      result.error = message;
      console.error(`[cron:${rec.name}]`, err);
    } finally {
      state.running = false;
      state.durationMs = Date.now() - startedAt;
      result.durationMs = state.durationMs;
    }
    return result;
  }
}
