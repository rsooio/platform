import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { PlatformError, errorMessage } from './types.ts';
import type { PlatformRecord } from './types.ts';
import { RESERVED_FROM_FIELDS } from './store.ts';
import type { Store } from './store.ts';

export type FieldType = 'string' | 'text' | 'number' | 'boolean' | 'date' | 'json';

export interface ModelField {
  name: string;
  type: FieldType;
  label?: string;
  required?: boolean;
  default?: unknown;
}

export interface Row {
  id: string;
  createdAt: number;
  updatedAt: number;
  [key: string]: any;
}

export interface Collection {
  list(): Row[];
  get(id: string): Row | null;
  create(input: Record<string, any>): Row;
  update(id: string, patch: Record<string, any>): Row;
  remove(id: string): boolean;
  count(): number;
}

export interface DbApi {
  model(name: string): Collection;
  models(): string[];
}

export class Db {
  private tables: Record<string, Row[]> = {};
  private file: string;
  private store: Store;

  constructor(file: string, store: Store) {
    this.file = file;
    this.store = store;
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data && typeof data.tables === 'object' && data.tables !== null) {
        this.tables = data.tables;
      }
    } catch (err) {
      console.warn(`[db] 数据库文件解析失败 (${this.file}), 已忽略: ${errorMessage(err)}`);
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ tables: this.tables }, null, 2));
    fs.renameSync(tmp, this.file);
  }

  private definition(name: string): { record: PlatformRecord; fields: ModelField[] } {
    const record = this.store.find('model', name);
    if (!record) throw new PlatformError(404, `数据模型不存在: ${name}`);
    return { record, fields: Array.isArray(record.config.fields) ? (record.config.fields as ModelField[]) : [] };
  }

  hasTable(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.tables, name);
  }

  hasModel(name: string): boolean {
    return !!this.store.find('model', name);
  }

  rows(model: string): Row[] {
    this.definition(model);
    return structuredClone(this.tables[model] ?? []);
  }

  count(model: string): number {
    this.definition(model);
    return (this.tables[model] ?? []).length;
  }

  create(model: string, input: Record<string, any>): Row {
    const { fields } = this.definition(model);
    const now = Date.now();
    const row: Row = {
      id: randomBytes(6).toString('hex'),
      createdAt: now,
      updatedAt: now,
    };
    Object.assign(row, this.pickFields(fields, input, false));
    const table = this.tables[model] ?? [];
    table.push(row);
    this.tables[model] = table;
    this.persist();
    return structuredClone(row);
  }

  update(model: string, id: string, patch: Record<string, any>): Row {
    const { fields } = this.definition(model);
    const table = this.tables[model] ?? [];
    const index = table.findIndex((row) => row.id === id);
    if (index < 0) throw new PlatformError(404, '记录不存在');
    const values = this.pickFields(fields, patch, true);
    const next: Row = { ...table[index], ...values, updatedAt: Date.now() };
    table[index] = next;
    this.tables[model] = table;
    this.persist();
    return structuredClone(next);
  }

  remove(model: string, id: string): boolean {
    this.definition(model);
    const table = this.tables[model] ?? [];
    const next = table.filter((row) => row.id !== id);
    const removed = next.length !== table.length;
    if (removed) {
      this.tables[model] = next;
      this.persist();
    }
    return removed;
  }

  drop(model: string): void {
    if (!this.hasTable(model)) return;
    delete this.tables[model];
    this.persist();
  }

  api(): DbApi {
    return {
      model: (name: string) => this.collection(name),
      models: () => this.store.list('model').map((rec) => rec.name),
    };
  }

  collection(name: string): Collection {
    this.definition(name);
    return {
      list: () => this.rows(name),
      get: (id: string) => {
        const row = (this.tables[name] ?? []).find((item) => item.id === id);
        return row ? structuredClone(row) : null;
      },
      create: (input) => this.create(name, input),
      update: (id, patch) => this.update(name, id, patch),
      remove: (id) => this.remove(name, id),
      count: () => (this.tables[name] ?? []).length,
    };
  }

  private pickFields(fields: ModelField[], input: Record<string, any>, partial: boolean): Record<string, any> {
    const source = input && typeof input === 'object' ? input : {};
    const out: Record<string, any> = {};

    if (fields.length === 0) {
      for (const [key, value] of Object.entries(source)) {
        if (RESERVED_FROM_FIELDS.includes(key) || value === undefined) continue;
        out[key] = value === null ? null : structuredClone(value);
      }
      return out;
    }

    for (const field of fields) {
      const label = field.label || field.name;
      let value = source[field.name];
      if (value === undefined) {
        if (partial) continue;
        if (field.default !== undefined) {
          out[field.name] = structuredClone(field.default);
          continue;
        }
        if (field.required) throw new PlatformError(400, `字段「${label}」必填`);
        continue;
      }
      if (value === null) {
        if (field.required) throw new PlatformError(400, `字段「${label}」必填`);
        out[field.name] = null;
        continue;
      }
      out[field.name] = this.checkValue(field, value);
    }
    return out;
  }

  private checkValue(field: ModelField, value: any): any {
    const label = field.label || field.name;
    if (field.required && typeof value === 'string' && value.trim() === '') {
      throw new PlatformError(400, `字段「${label}」必填`);
    }
    switch (field.type) {
      case 'string':
      case 'text':
        if (typeof value !== 'string') throw new PlatformError(400, `字段「${label}」必须是字符串`);
        return value;
      case 'number':
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new PlatformError(400, `字段「${label}」必须是数字`);
        }
        return value;
      case 'boolean':
        if (typeof value !== 'boolean') throw new PlatformError(400, `字段「${label}」必须是布尔值`);
        return value;
      case 'date':
        if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
          throw new PlatformError(400, `字段「${label}」必须是日期字符串`);
        }
        return value;
      case 'json':
        return structuredClone(value);
      default:
        throw new PlatformError(400, `字段「${label}」类型未知: ${String(field.type)}`);
    }
  }
}
