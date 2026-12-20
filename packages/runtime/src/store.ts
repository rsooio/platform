import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import * as cron from 'node-cron';
import { PlatformError } from './types.ts';
import type { PlatformRecord, RecordInput, RecordType } from './types.ts';

export const RECORD_TYPES: RecordType[] = ['page', 'component', 'module', 'endpoint', 'cron', 'model'];
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
export const MODEL_FIELD_TYPES = ['string', 'text', 'number', 'boolean', 'date', 'json'];
export const RESERVED_FROM_FIELDS = ['id', 'createdAt', 'updatedAt'];

const TYPE_LABELS: Record<RecordType, string> = {
  page: '页面',
  component: '组件',
  module: '模块',
  endpoint: '接口',
  cron: '定时任务',
  model: '数据模型',
};

const SLUG_RE = /^[A-Za-z0-9_-]+$/;
const MODEL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type StoreEvent = { kind: 'save' | 'remove'; record: PlatformRecord };

function fail(message: string, status = 400): never {
  throw new PlatformError(status, message);
}

export class Store {
  private records = new Map<string, PlatformRecord>();
  private listeners = new Set<(event: StoreEvent) => void>();
  private file: string;

  constructor(file: string) {
    this.file = file;
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const rec of Array.isArray(data?.records) ? data.records : []) {
        if (rec && typeof rec.id === 'string') this.records.set(rec.id, rec);
      }
    } catch (err) {
      throw new Error(`数据中心文件解析失败 (${this.file}): ${err instanceof Error ? err.message : err}`);
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ records: [...this.records.values()] }, null, 2));
    fs.renameSync(tmp, this.file);
  }

  private emit(event: StoreEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('[store] listener error:', err);
      }
    }
  }

  onChange(listener: (event: StoreEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(type?: RecordType): PlatformRecord[] {
    const all = [...this.records.values()];
    return structuredClone(type ? all.filter((rec) => rec.type === type) : all);
  }

  get(id: string): PlatformRecord | undefined {
    const rec = this.records.get(id);
    return rec ? structuredClone(rec) : undefined;
  }

  find(type: RecordType, name: string): PlatformRecord | undefined {
    for (const rec of this.records.values()) {
      if (rec.type === type && rec.name === name) return structuredClone(rec);
    }
    return undefined;
  }

  save(input: RecordInput): PlatformRecord {
    if (!input || typeof input !== 'object') fail('记录格式错误');
    const type = input.type;
    if (!RECORD_TYPES.includes(type)) fail(`未知数据类型: ${String(type)}`);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) fail('name 不能为空');
    if (name.length > 160) fail('name 过长');
    let config = input.config ?? {};
    if (typeof config !== 'object' || config === null || Array.isArray(config)) fail('config 必须是 JSON 对象');
    config = structuredClone(config);
    const code = typeof input.code === 'string' ? input.code : '';

    let existing: PlatformRecord | undefined;
    if (input.id) {
      existing = this.records.get(input.id);
      if (!existing) fail(`记录不存在: ${input.id}`, 404);
    }
    const id = existing?.id ?? `${type}_${randomBytes(4).toString('hex')}`;
    const selfId = existing?.id ?? '';
    const dup = this.findDuplicate(type, name, selfId);
    if (dup) fail(`已存在同名${TYPE_LABELS[type]}: ${name}`, 409);

    const normalized = this.validateByType(type, name, config, code, selfId);
    const now = Date.now();
    const record: PlatformRecord = {
      id,
      type,
      name,
      config: normalized.config,
      code: normalized.code,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.records.set(id, record);
    this.persist();
    const copy = structuredClone(record);
    this.emit({ kind: 'save', record: copy });
    return structuredClone(copy);
  }

  remove(id: string): PlatformRecord {
    const rec = this.records.get(id);
    if (!rec) fail('记录不存在', 404);
    this.records.delete(id);
    this.persist();
    const copy = structuredClone(rec);
    this.emit({ kind: 'remove', record: copy });
    return copy;
  }

  private findDuplicate(type: RecordType, name: string, selfId: string): PlatformRecord | undefined {
    for (const rec of this.records.values()) {
      if (rec.type === type && rec.name === name && rec.id !== selfId) return rec;
    }
    return undefined;
  }

  private validateByType(
    type: RecordType,
    name: string,
    config: Record<string, any>,
    code: string,
    selfId: string,
  ): { config: Record<string, any>; code: string } {
    if (type === 'page' || type === 'component') {
      if (!SLUG_RE.test(name)) fail(`${TYPE_LABELS[type]}名称只能包含字母、数字、下划线和短横线`);
      if (type === 'page') {
        const route = typeof config.route === 'string' ? config.route.trim() : '';
        if (!route.startsWith('/') || /\s/.test(route)) fail('页面 route 必须以 / 开头且不能包含空格');
        if (this.isReservedRoute(route)) fail(`route 使用了保留路径: ${route}`);
        for (const rec of this.records.values()) {
          if (rec.type === 'page' && rec.id !== selfId && rec.config.route === route) {
            fail(`route 已被页面 ${rec.name} 使用: ${route}`, 409);
          }
        }
        return { config: { route, title: typeof config.title === 'string' ? config.title : '' }, code };
      }
      return { config: {}, code };
    }

    if (type === 'module') {
      if (!/^[\w.-]+(?:\/[\w.-]+)*\.js$/.test(name)) {
        fail('模块路径不合法，应为类似 todos.js 或 lib/validate.js 的路径');
      }
      const segs = name.split('/');
      if (segs.some((seg) => !/^[\w.-]+$/.test(seg) || seg === '.' || seg === '..')) {
        fail('模块路径不合法');
      }
      if (name === 'db.js' || name === 'db/index.js') {
        fail('模块名 db.js / db/index.js 为保留名称（对应虚拟模块 db）', 409);
      }
      return { config: {}, code };
    }

    if (type === 'endpoint') {
      if (!SLUG_RE.test(name)) fail('接口名称只能包含字母、数字、下划线和短横线');
      const method = String(config.method || 'GET').toUpperCase();
      if (!HTTP_METHODS.includes(method)) fail(`不支持的请求方法: ${method}`);
      const endpointPath = typeof config.path === 'string' ? config.path.trim() : '';
      if (!endpointPath.startsWith('/') || /\s/.test(endpointPath)) fail('接口 path 必须以 / 开头且不能包含空格');
      if (this.isReservedRoute(endpointPath) || endpointPath === '/assets' || endpointPath.startsWith('/assets/')) {
        fail(`接口 path 使用了保留路径: ${endpointPath}`);
      }
      const module = typeof config.module === 'string' ? config.module.trim() : '';
      if (!module) fail('接口必须指定模块');
      const handler = typeof config.handler === 'string' && config.handler.trim() ? config.handler.trim() : 'main';
      for (const rec of this.records.values()) {
        if (
          rec.type === 'endpoint' &&
          rec.id !== selfId &&
          String(rec.config.method).toUpperCase() === method &&
          rec.config.path === endpointPath
        ) {
          fail(`接口路径已被 ${rec.name} 使用: ${method} ${endpointPath}`, 409);
        }
      }
      return { config: { method, path: endpointPath, module, handler }, code: '' };
    }

    if (type === 'cron') {
      if (!SLUG_RE.test(name)) fail('定时任务名称只能包含字母、数字、下划线和短横线');
      const schedule = typeof config.schedule === 'string' ? config.schedule.trim() : '';
      if (!schedule || !cron.validate(schedule)) fail('Cron 表达式无效');
      const module = typeof config.module === 'string' ? config.module.trim() : '';
      if (!module) fail('定时任务必须指定模块');
      const handler = typeof config.handler === 'string' && config.handler.trim() ? config.handler.trim() : 'main';
      return { config: { schedule, module, handler, enabled: config.enabled !== false }, code: '' };
    }

    // model
    if (!MODEL_NAME_RE.test(name)) fail('模型名称只能包含字母、数字、下划线，且不能以数字开头');
    const rawFields = config.fields ?? [];
    if (!Array.isArray(rawFields)) fail('fields 必须是数组');
    const seen = new Set<string>();
    const fields: Array<Record<string, any>> = [];
    for (const raw of rawFields) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('字段定义必须是对象');
      const fname = typeof raw.name === 'string' ? raw.name.trim() : '';
      if (!IDENT_RE.test(fname)) fail(`字段名不合法: ${fname || '(空)'}`);
      if (RESERVED_FROM_FIELDS.includes(fname)) fail(`字段名 ${fname} 为保留字段`);
      if (seen.has(fname)) fail(`字段重复: ${fname}`);
      seen.add(fname);
      const ftype = String(raw.type || 'string');
      if (!MODEL_FIELD_TYPES.includes(ftype)) fail(`字段 ${fname} 的类型不支持: ${ftype}`);
      const field: Record<string, any> = { name: fname, type: ftype };
      if (typeof raw.label === 'string' && raw.label.trim()) field.label = raw.label.trim();
      if (raw.required === true) field.required = true;
      if (raw.default !== undefined) field.default = raw.default;
      fields.push(field);
    }
    return { config: { fields }, code: '' };
  }

  private isReservedRoute(route: string): boolean {
    return (
      route === '/admin' ||
      route.startsWith('/admin/') ||
      route === '/__platform' ||
      route.startsWith('/__platform/') ||
      route === '/__client' ||
      route.startsWith('/__client/') ||
      route === '/assets' ||
      route.startsWith('/assets/')
    );
  }
}
