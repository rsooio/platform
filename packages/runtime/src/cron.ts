import * as cron from 'node-cron';
import { PlatformError, errorMessage, toJsonSafe } from './types.ts';
import type { Store } from './store.ts';
import type { Db } from './db.ts';
import type { ModuleSystem } from './modules.ts';

export interface JobState {
  id: string;
  name: string;
  schedule: string;
  module: string;
  handler: string;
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

export class Scheduler {
  private store: Store;
  private modules: ModuleSystem;
  private db: Db;
  private tasks = new Map<string, { task: cron.ScheduledTask; key: string }>();
  private states = new Map<string, JobState>();
  private off: (() => void) | null = null;
  private started = false;

  constructor(store: Store, modules: ModuleSystem, db: Db) {
    this.store = store;
    this.modules = modules;
    this.db = db;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.reload();
    this.off = this.store.onChange(() => this.reload());
  }

  stop(): void {
    this.off?.();
    this.off = null;
    for (const { task } of this.tasks.values()) {
      try {
        void task.stop();
      } catch {
        // ignore
      }
    }
    this.tasks.clear();
    this.states.clear();
    this.started = false;
  }

  reload(): void {
    const records = this.store.list('cron');
    const seen = new Set<string>();

    for (const rec of records) {
      seen.add(rec.id);
      const cfg = rec.config ?? {};
      const schedule = String(cfg.schedule ?? '');
      const moduleFile = String(cfg.module ?? '');
      const handler = String(cfg.handler || 'main');
      const enabled = cfg.enabled !== false;

      let state = this.states.get(rec.id);
      if (!state) {
        state = {
          id: rec.id,
          name: rec.name,
          schedule,
          module: moduleFile,
          handler,
          enabled,
          running: false,
        };
        this.states.set(rec.id, state);
      } else {
        state.name = rec.name;
        state.schedule = schedule;
        state.module = moduleFile;
        state.handler = handler;
        state.enabled = enabled;
      }

      const key = JSON.stringify([schedule, moduleFile, handler, enabled]);
      const existing = this.tasks.get(rec.id);
      if (existing && existing.key === key) continue;
      if (existing) {
        try {
          void existing.task.stop();
        } catch {
          // ignore
        }
        this.tasks.delete(rec.id);
      }
      if (!enabled) continue;
      if (!cron.validate(schedule)) {
        state.lastError = `无效的 Cron 表达式: ${schedule}`;
        continue;
      }
      try {
        const task = cron.schedule(schedule, () => {
          void this.run(rec.id, 'cron');
        });
        this.tasks.set(rec.id, { task, key });
      } catch (err) {
        state.lastError = errorMessage(err);
      }
    }

    for (const id of [...this.states.keys()]) {
      if (seen.has(id)) continue;
      const existing = this.tasks.get(id);
      if (existing) {
        try {
          void existing.task.stop();
        } catch {
          // ignore
        }
      }
      this.tasks.delete(id);
      this.states.delete(id);
    }
  }

  list(): JobState[] {
    return [...this.states.values()].map((state) => structuredClone(state));
  }

  async run(id: string, trigger: 'cron' | 'manual'): Promise<RunResult> {
    const state = this.states.get(id);
    if (!state) throw new PlatformError(404, '定时任务不存在');
    if (state.running) {
      if (trigger === 'manual') throw new PlatformError(409, '任务正在运行');
      return { ok: false, skipped: true, durationMs: 0 };
    }

    state.running = true;
    const startedAt = Date.now();
    const result: RunResult = { ok: false, durationMs: 0 };
    try {
      const ctx = {
        trigger,
        job: { id: state.id, name: state.name, schedule: state.schedule },
        method: 'CRON',
        path: '',
        params: {},
        query: {},
        headers: {},
        db: this.db.api(),
        log: (...args: unknown[]) => console.log(`[cron:${state.name}]`, ...args),
      };
      const value = await this.modules.createSession().invoke(state.module, state.handler, ctx);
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
      console.error(`[cron:${state.name}]`, err);
    } finally {
      state.running = false;
      state.durationMs = Date.now() - startedAt;
      result.durationMs = state.durationMs;
    }
    return result;
  }

  async runNow(id: string): Promise<RunResult> {
    if (!this.states.has(id)) throw new PlatformError(404, '定时任务不存在');
    return this.run(id, 'manual');
  }
}
