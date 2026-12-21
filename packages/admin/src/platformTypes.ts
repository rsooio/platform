/**
 * 注入到 Monaco TypeScript 服务的平台类型声明。
 * 提供：全局 ctx / db / 行类型、'platform' 类型模块、'db' / 'runtime' / 'react' / 'react-router-dom' 的 ambient 声明。
 */
export const PLATFORM_TYPES = `declare module 'platform' {
  export interface Row {
    id: string;
    createdAt: number;
    updatedAt: number;
    [key: string]: any;
  }

  export interface Collection<T extends Row = Row> {
    list(): T[];
    get(id: string): T | null;
    create(input: Partial<T> & Record<string, any>): T;
    update(id: string, patch: Partial<T> & Record<string, any>): T;
    remove(id: string): boolean;
    count(): number;
  }

  export interface Db {
    model<T extends Row = Row>(name: string): Collection<T>;
    models(): string[];
  }

  export interface EndpointContext {
    method: string;
    path: string;
    params: Record<string, string>;
    query: Record<string, string>;
    body: any;
    headers: Record<string, string>;
    db: Db;
    log(...args: unknown[]): void;
  }

  export interface CronJob {
    id: string;
    name: string;
    schedule: string;
  }

  export interface CronContext {
    trigger: 'cron' | 'manual';
    job: CronJob;
    method: 'CRON';
    path: string;
    params: Record<string, string>;
    query: Record<string, string>;
    headers: Record<string, string>;
    db: Db;
    log(...args: unknown[]): void;
  }

  export type EndpointHandler = (ctx: EndpointContext) => any;
  export type CronHandler = (ctx: CronContext) => any;

  export interface FlagContext {
    user: string | null;
    tenant: string | null;
    headers: Record<string, string>;
    appKey: string;
    [key: string]: any;
  }

  export interface EndpointDescriptor {
    id: string;
    name: string;
    config: { method: string; path: string };
    metadata: any;
    handler(ctx: EndpointContext): Promise<any>;
  }

  export interface EndpointBootstrapConfig {
    appKey: string;
    endpoints: EndpointDescriptor[];
    db: Db;
    log(...args: unknown[]): void;
  }

  export interface CronDescriptor {
    id: string;
    name: string;
    config: { schedule: string; enabled: boolean };
    metadata: any;
    handler(ctx?: any): Promise<any>;
  }

  export interface CronBootstrapConfig {
    appKey: string;
    crons: CronDescriptor[];
    events: CronEventSystem;
    db: Db;
    log(...args: unknown[]): void;
  }

  export interface CronEventSystem {
    schedule(expression: string, handler: () => unknown): any;
  }

  export interface FrontendBootstrapConfig {
    app: { key: string; title?: string };
    frontend: { key: string; title?: string };
    snapshot: string;
    evalContext: { user?: string | null; tenant?: string | null };
    pages: Array<{ id: string; name: string; route: string; title?: string; entry: string }>;
    basename: string;
    load(hash: string): any;
    loadPage(page: any): any;
  }

}

type Row = import('platform').Row;
type Collection<T extends Row = Row> = import('platform').Collection<T>;
type Db = import('platform').Db;
type EndpointContext = import('platform').EndpointContext;
type CronJob = import('platform').CronJob;
type CronContext = import('platform').CronContext;
type EndpointHandler = import('platform').EndpointHandler;
type CronHandler = import('platform').CronHandler;
type FlagContext = import('platform').FlagContext;
type EndpointDescriptor = import('platform').EndpointDescriptor;
type EndpointBootstrapConfig = import('platform').EndpointBootstrapConfig;
type CronDescriptor = import('platform').CronDescriptor;
type CronBootstrapConfig = import('platform').CronBootstrapConfig;
type CronEventSystem = import('platform').CronEventSystem;
type FrontendBootstrapConfig = import('platform').FrontendBootstrapConfig;

declare function require(id: string): any;
declare const module: { exports: any };
declare const exports: any;

interface FetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<any>;
  text(): Promise<string>;
}
declare function fetch(
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<FetchResponse>;

declare namespace JSX {
  interface Element {
    [key: string]: any;
  }
  interface ElementClass {
    render: any;
  }
  interface ElementAttributesProperty {
    props: {};
  }
  interface ElementChildrenAttribute {
    children: {};
  }
  interface IntrinsicElements {
    [elemName: string]: any;
  }
}

declare module 'db' {
  export function model<T extends Row = Row>(name: string): Collection<T>;
  export function models(): string[];
  const db: Db;
  export default db;
}

declare module 'runtime' {
  export const h: any;
  export const React: any;
}

declare module 'react' {
  export type ReactNode = any;
  export type SetStateAction<S> = S | ((prevState: S) => S);
  export type Dispatch<A> = (value: A) => void;
  export type FC<P = {}> = (props: P) => any;
  export function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps?: readonly unknown[]): T;
  export function useCallback<T extends (...args: any[]) => any>(callback: T, deps?: readonly unknown[]): T;
  export function useRef<T>(initialValue: T): { current: T };
  export function useRef<T = any>(initialValue?: T | null): { current: T | null };
  export function useContext<T = any>(context: any): T;
  export function useReducer(reducer: any, initialState: any, init?: any): [any, (action: any) => void];
  export const Fragment: any;
  const React: any;
  export default React;
}

declare module 'react/jsx-runtime' {
  export const jsx: any;
  export const jsxs: any;
  export const Fragment: any;
}

declare module 'react-dom' {
  const ReactDOM: any;
  export default ReactDOM;
}

declare module 'react-router-dom' {
  export interface SearchParams {
    get(name: string): string | null;
    getAll(name: string): string[];
    has(name: string): boolean;
    set(name: string, value: string): void;
    toString(): string;
  }
  export const Link: any;
  export const NavLink: any;
  export const Outlet: any;
  export function useNavigate(): (to: string | number, options?: { replace?: boolean; state?: any }) => void;
  export function useParams<T extends Record<string, string | undefined> = Record<string, string | undefined>>(): T;
  export function useSearchParams(): [SearchParams, (next: any, options?: { replace?: boolean }) => void];
  export function useLocation(): { pathname: string; search: string; hash: string; state: any };
}
`;
