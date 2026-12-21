export type RecordType = 'app' | 'frontend' | 'page' | 'module' | 'endpoint' | 'cron' | 'model' | 'script' | 'platform';

export interface PlatformRecord {
  id: string;
  type: RecordType;
  name: string;
  config: Record<string, any>;
  code: string;
  bootstrap?: string;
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
  bootstrap?: string;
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

export interface SnapshotMeta {
  id: string;
  name: string;
  message?: string;
  hash: string;
  createdAt: number;
}

export interface RuntimeInfo {
  id: string;
  appKey: string;
  kind: 'backend' | 'frontend';
  url: string;
  connectedAt: number;
  lastSeen: number;
  stats: Record<string, any>;
}

export interface DeployConfig {
  appKey: string;
  config: {
    runtimeEnv: string;
    dockerCompose: string;
  };
}

export interface PlatformCodeFile {
  id: string;
  name: string;
  code: string;
  updatedAt: number;
}

export interface PlatformSnapshotInfo {
  root: string;
  entries: { server: string; admin: string; adminHtml: string };
}
