export type RecordType = 'app' | 'frontend' | 'page' | 'module' | 'endpoint' | 'cron' | 'model';

export interface PlatformRecord {
  id: string;
  type: RecordType;
  name: string;
  config: Record<string, any>;
  code: string;
  appKey?: string;
  frontend?: string;
  createdAt: number;
  updatedAt: number;
}

export interface RecordDraft {
  id?: string;
  type: RecordType;
  name?: string;
  config: Record<string, any>;
  code: string;
  appKey?: string;
  frontend?: string;
}

export interface RunResult {
  ok: boolean;
  skipped?: boolean;
  result?: unknown;
  error?: string;
  durationMs: number;
}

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

export interface Row {
  id: string;
  createdAt: number;
  updatedAt: number;
  [key: string]: any;
}
