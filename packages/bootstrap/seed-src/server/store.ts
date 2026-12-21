import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import * as cron from 'node-cron';
import { PlatformError } from './types.ts';
import { defaultBootstrapFor } from './scripts.ts';
import type { PlatformRecord, RecordInput, RecordType } from './types.ts';

export const RECORD_TYPES: RecordType[] = ['app', 'frontend', 'page', 'module', 'endpoint', 'cron', 'model', 'script', 'platform'];
export const APP_RECORD_TYPES: RecordType[] = ['frontend', 'page', 'endpoint', 'cron', 'model', 'script'];
export const SCRIPT_NAMES = ['flag', 'endpoint-bootstrap', 'cron-bootstrap'];
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
export const MODEL_FIELD_TYPES = ['string', 'text', 'number', 'boolean', 'date', 'json'];
export const RESERVED_FROM_FIELDS = ['id', 'createdAt', 'updatedAt'];

const APP_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const MODEL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PATH_SEG_RE = /^[\w.-]+$/;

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
    const rawName = typeof input.name === 'string' ? input.name.trim() : '';
    const appKeyInput = typeof input.appKey === 'string' ? input.appKey.trim() : '';
    const frontendInput = typeof input.frontend === 'string' ? input.frontend.trim() : '';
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

    const normalized = this.validateByType(type, rawName, config, code, selfId, appKeyInput, frontendInput, existing);
    const bootstrap =
      type === 'frontend'
        ? typeof input.bootstrap === 'string'
          ? input.bootstrap
          : existing?.bootstrap || defaultBootstrapFor(type)
        : undefined;

    const record: PlatformRecord = {
      id,
      type,
      name: normalized.name,
      config: normalized.config,
      code: normalized.code,
      ...(bootstrap !== undefined ? { bootstrap } : {}),
      ...(normalized.appKey !== undefined ? { appKey: normalized.appKey } : {}),
      ...(normalized.frontend !== undefined ? { frontend: normalized.frontend } : {}),
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
    this.records.set(id, record);

    // 应用 appKey 修改时，同步资源归属与其他应用的依赖引用
    if (type === 'app' && existing && existing.name !== record.name) {
      for (const rec of this.records.values()) {
        if (rec.appKey === existing.name && APP_RECORD_TYPES.includes(rec.type)) {
          rec.appKey = record.name;
        }
        if (rec.type === 'app' && Array.isArray(rec.config?.dependencies)) {
          const deps = rec.config.dependencies as string[];
          if (deps.includes(existing.name)) {
            rec.config = {
              ...rec.config,
              dependencies: deps.map((dep) => (dep === existing.name ? record.name : dep)),
            };
          }
        }
      }
    }

    // 前端应用改名时，同步其页面归属
    if (type === 'frontend' && existing && existing.name !== record.name) {
      for (const rec of this.records.values()) {
        if (rec.type === 'page' && rec.appKey === existing.appKey && rec.frontend === existing.name) {
          rec.frontend = record.name;
        }
      }
    }

    this.persist();
    const copy = structuredClone(record);
    this.emit({ kind: 'save', record: copy });
    return structuredClone(copy);
  }

  remove(id: string): PlatformRecord {
    const rec = this.records.get(id);
    if (!rec) fail('记录不存在', 404);
    if (rec.type === 'app') fail('应用不可删除', 400);
    if (rec.type === 'script') fail('内置脚本不可删除', 400);
    if (rec.type === 'platform') fail('平台代码不可删除', 400);
    if (rec.type === 'frontend') {
      for (const other of [...this.records.values()]) {
        if (other.type === 'page' && other.appKey === rec.appKey && other.frontend === rec.name) {
          this.records.delete(other.id);
        }
      }
    }
    this.records.delete(id);
    this.persist();
    const copy = structuredClone(rec);
    this.emit({ kind: 'remove', record: copy });
    return copy;
  }

  /** 仅用于启动时数据迁移（移除旧记录） */
  forceRemove(id: string): void {
    if (this.records.delete(id)) this.persist();
  }

  private findDuplicate(type: RecordType, name: string, selfId: string): PlatformRecord | undefined {
    for (const rec of this.records.values()) {
      if (rec.type === type && rec.name === name && rec.id !== selfId) return rec;
    }
    return undefined;
  }

  private validateByType(
    type: RecordType,
    rawName: string,
    config: Record<string, any>,
    code: string,
    selfId: string,
    appKeyInput: string,
    frontendInput: string,
    existing: PlatformRecord | undefined,
  ): { name: string; config: Record<string, any>; code: string; appKey?: string; frontend?: string } {
    if (type === 'app') {
      const name = rawName;
      if (!name) fail('appKey 不能为空');
      if (!APP_KEY_RE.test(name)) fail('appKey 只能包含字母、数字、下划线和短横线，且以字母或数字开头');
      if (this.findDuplicate('app', name, selfId)) fail(`应用标识已存在: ${name}`, 409);
      const rawDeps = Array.isArray(config.dependencies) ? config.dependencies : [];
      const dependencies: string[] = [];
      for (const rawDep of rawDeps) {
        const dep = String(rawDep || '').trim();
        if (!dep) continue;
        if (dep === name) fail('应用不能依赖自己');
        if (dependencies.includes(dep)) fail(`依赖应用重复: ${dep}`);
        if (!this.find('app', dep)) fail(`依赖的应用不存在: ${dep}`);
        dependencies.push(dep);
      }
      const reaches = (from: string, target: string, seen: Set<string>): boolean => {
        if (from === target) return true;
        if (seen.has(from)) return false;
        seen.add(from);
        const fromApp = this.find('app', from);
        const list = Array.isArray(fromApp?.config?.dependencies) ? fromApp!.config.dependencies : [];
        return list.some((dep: string) => reaches(dep, target, seen));
      };
      for (const dep of dependencies) {
        if (reaches(dep, name, new Set())) fail(`应用依赖不能成环: ${dep}`);
      }
      return {
        name,
        config: {
          title: typeof config.title === 'string' ? config.title : '',
          dependencies,
        },
        code: '',
      };
    }

    if (type === 'platform') {
      const name = rawName;
      if (!name) fail('平台文件路径不能为空');
      if (!/^(server|admin)\//.test(name)) fail('平台文件路径必须以 server/ 或 admin/ 开头');
      if (!/\.(ts|tsx|js|jsx|css|html|json)$/.test(name)) fail('平台文件类型不支持');
      const segs = name.split('/');
      if (segs.some((seg) => !PATH_SEG_RE.test(seg) || seg === '.' || seg === '..')) fail('文件路径不合法');
      for (const rec of this.records.values()) {
        if (rec.type === 'platform' && rec.id !== selfId && rec.name === name) {
          fail(`平台文件已存在: ${name}`, 409);
        }
      }
      return { name, config: {}, code };
    }

    if (type === 'module') {
      const name = rawName;
      if (!name) fail('文件路径不能为空');
      if (!/\.(js|jsx|ts|tsx)$/.test(name)) fail('文件路径必须以 .js、.jsx、.ts 或 .tsx 结尾');
      const segs = name.split('/');
      if (segs.some((seg) => !PATH_SEG_RE.test(seg) || seg === '.' || seg === '..')) {
        fail('文件路径不合法');
      }
      if (/^db\.(js|jsx|ts|tsx)$/.test(name) || /^db\/index\.(js|jsx|ts|tsx)$/.test(name)) {
        fail('文件路径 db.* / db/index.* 为保留名称（对应虚拟模块 db）', 409);
      }
      for (const rec of this.records.values()) {
        if (rec.type === 'module' && rec.id !== selfId && rec.name === name) {
          fail(`文件已存在: ${name}`, 409);
        }
      }
      return { name, config: {}, code };
    }

    // 以下类型归属应用：frontend / page / endpoint / cron / model
    const appKey = appKeyInput || existing?.appKey || '';
    if (!appKey) fail('缺少 appKey');
    if (!this.find('app', appKey)) fail(`应用不存在: ${appKey}`, 404);

    if (type === 'frontend') {
      const name = rawName;
      if (!name) fail('前端应用标识不能为空');
      if (!APP_KEY_RE.test(name)) fail('前端应用标识只能包含字母、数字、下划线和短横线，且以字母或数字开头');
      for (const rec of this.records.values()) {
        if (rec.type === 'frontend' && rec.appKey === appKey && rec.id !== selfId && rec.name === name) {
          fail(`该应用已存在同名前端应用: ${name}`, 409);
        }
      }
      return {
        name,
        config: { title: typeof config.title === 'string' ? config.title : '' },
        code: '',
        appKey,
      };
    }

    if (type === 'script') {
      const name = rawName;
      if (!SCRIPT_NAMES.includes(name)) fail(`未知脚本: ${name || '(空)'}`);
      for (const rec of this.records.values()) {
        if (rec.type === 'script' && rec.appKey === appKey && rec.id !== selfId && rec.name === name) {
          fail(`脚本已存在: ${name}`, 409);
        }
      }
      return { name, config: {}, code, appKey };
    }

    if (type === 'model') {
      const name = rawName;
      if (!name) fail('模型名称不能为空');
      if (!MODEL_NAME_RE.test(name)) fail('模型名称只能包含字母、数字、下划线，且不能以数字开头');
      for (const rec of this.records.values()) {
        if (rec.type === 'model' && rec.appKey === appKey && rec.id !== selfId && rec.name === name) {
          fail(`该应用已存在同名数据模型: ${name}`, 409);
        }
      }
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
      return { name, config: { fields }, code: '', appKey };
    }

    if (type === 'page') {
      const frontend = frontendInput || existing?.frontend || '';
      if (!frontend) fail('页面必须属于某个前端应用');
      const frontendRec = this.list('frontend').find(
        (rec) => rec.appKey === appKey && rec.name === frontend,
      );
      if (!frontendRec) fail(`前端应用不存在: ${appKey}/${frontend}`, 404);
      const route = typeof config.route === 'string' ? config.route.trim() : '';
      if (!route.startsWith('/') || /\s/.test(route)) fail('页面 route 必须以 / 开头且不能包含空格');
      if (this.isReservedRoute(route)) fail(`route 使用了保留路径: ${route}`);
      for (const rec of this.records.values()) {
        if (
          rec.type === 'page' &&
          rec.appKey === appKey &&
          rec.frontend === frontend &&
          rec.id !== selfId &&
          rec.config.route === route
        ) {
          fail(`route 已被页面 ${rec.config.title || rec.config.route} 使用: ${route}`, 409);
        }
      }
      return {
        name: route,
        config: { route, title: typeof config.title === 'string' ? config.title : '' },
        code,
        appKey,
        frontend,
      };
    }

    if (type === 'endpoint') {
      const method = String(config.method || 'GET').toUpperCase();
      if (!HTTP_METHODS.includes(method)) fail(`不支持的请求方法: ${method}`);
      const endpointPath = typeof config.path === 'string' ? config.path.trim() : '';
      if (!endpointPath.startsWith('/') || /\s/.test(endpointPath)) fail('接口 path 必须以 / 开头且不能包含空格');
      if (this.isReservedRoute(endpointPath) || endpointPath === '/assets' || endpointPath.startsWith('/assets/')) {
        fail(`接口 path 使用了保留路径: ${endpointPath}`);
      }
      for (const rec of this.records.values()) {
        if (
          rec.type === 'endpoint' &&
          rec.appKey === appKey &&
          rec.id !== selfId &&
          String(rec.config.method).toUpperCase() === method &&
          rec.config.path === endpointPath
        ) {
          fail(`接口路径已被使用: ${method} ${endpointPath}`, 409);
        }
      }
      return { name: `${method} ${endpointPath}`, config: { method, path: endpointPath }, code, appKey };
    }

    // cron
    const schedule = typeof config.schedule === 'string' ? config.schedule.trim() : '';
    if (!schedule || !cron.validate(schedule)) fail('Cron 表达式无效');
    return { name: schedule, config: { schedule, enabled: config.enabled !== false }, code, appKey };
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
