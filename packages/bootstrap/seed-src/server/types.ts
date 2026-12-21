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

export interface RecordInput {
  id?: string;
  type: RecordType;
  name?: string;
  config?: Record<string, any>;
  code?: string;
  bootstrap?: string;
  appKey?: string;
  frontend?: string;
}

export class PlatformError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'PlatformError';
    this.status = status;
  }
}

export function toJsonSafe(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function errorStatus(err: unknown, fallback = 500): number {
  if (err instanceof PlatformError) return err.status;
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 600 ? status : fallback;
}
