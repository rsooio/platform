import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { builtinModules, createRequire, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Generator } from '@jspm/generator';
import type { GeneratorOptions } from '@jspm/generator';

export interface NetworkRuntimeOptions {
  baseUrl?: string;
  defaultProvider?: string;
  env?: string[];
  cache?: boolean | 'offline';
  /** Bare specifier -> npm target, e.g. { hono: 'npm:hono@5.0.3' }. */
  packages?: Record<string, string>;
  /** Bare specifiers loaded from the host process instead of the network. */
  hostModules?: string[];
}

export interface EvaluateOptions {
  identifier?: string;
}

type ImportAttributes = Record<string, string | undefined>;

const hostRequire = createRequire(import.meta.url);
const builtins = new Set<string>();
for (const name of builtinModules) {
  builtins.add(name);
  builtins.add(`node:${name}`);
}
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isBuiltin(specifier: string): boolean {
  return specifier.startsWith('node:') || builtins.has(specifier);
}

function builtinId(specifier: string): string {
  return specifier.startsWith('node:') ? specifier : `node:${specifier}`;
}

function normalizeRemoteUrl(url: string): string {
  const match = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
  if (match) return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}`;
  return url;
}

function isTypeScriptUrl(url: string): boolean {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    // keep raw
  }
  return /\.(ts|mts|cts)$/.test(pathname);
}

export class NetworkRuntime {
  private readonly generator: Generator;
  private readonly baseUrl: URL;
  private readonly packages: Record<string, string>;
  private readonly hostModules: Set<string>;
  private readonly modules = new Map<string, Promise<vm.Module>>();
  private readonly specialModules = new Map<string, Promise<vm.Module>>();
  private readonly installed = new Set<string>();
  private installChain: Promise<void> = Promise.resolve();

  constructor(options: NetworkRuntimeOptions = {}) {
    this.baseUrl = new URL(options.baseUrl ?? 'app:///');
    this.packages = options.packages ?? {};
    this.hostModules = new Set(options.hostModules ?? []);
    const generatorOptions: GeneratorOptions = {
      baseUrl: this.baseUrl,
      defaultProvider: options.defaultProvider ?? 'jspm.io',
      env: options.env ?? ['browser', 'module', 'import', 'development'],
    };
    if (options.cache !== undefined) generatorOptions.cache = options.cache;
    this.generator = new Generator(generatorOptions);
  }

  get importMap() {
    return this.generator.getMap();
  }

  /** Link and evaluate module source text. */
  async evaluate(source: string, options: EvaluateOptions = {}): Promise<Record<string, unknown>> {
    const identifier = options.identifier ?? new URL('entry.js', this.baseUrl).href;
    const module = this.createModule(source, identifier);
    await this.instantiate(module);
    return module.namespace as Record<string, unknown>;
  }

  /** Load, link and evaluate a module by specifier (e.g. `npm:lit@3.2.0`). */
  async import(specifier: string, parentUrl?: string): Promise<Record<string, unknown>> {
    const parent = parentUrl ?? new URL('entry.js', this.baseUrl).href;
    const url = await this.resolveSpecifier(specifier, parent);
    const module = await this.loadModuleByUrl(url, {});
    await this.instantiate(module);
    return module.namespace as Record<string, unknown>;
  }

  private createModule(source: string, identifier: string): vm.SourceTextModule {
    return new vm.SourceTextModule(source, {
      identifier,
      initializeImportMeta: (meta) => {
        meta.url = identifier;
      },
      importModuleDynamically: this.importDynamic,
    });
  }

  private async instantiate(module: vm.Module): Promise<void> {
    if (module.status === 'unlinked') await module.link(this.linkModule);
    if (module.status === 'linked') await module.evaluate();
  }

  private linkModule = async (
    specifier: string,
    referencingModule: vm.Module,
    extra: { attributes: ImportAttributes },
  ): Promise<vm.Module> => {
    const url = await this.resolveSpecifier(specifier, referencingModule.identifier);
    return await this.loadModuleByUrl(url, extra.attributes);
  };

  private importDynamic = async (
    specifier: string,
    referencingModule: vm.Module,
    attributes: ImportAttributes,
  ): Promise<vm.Module> => {
    const url = await this.resolveSpecifier(specifier, referencingModule.identifier);
    const module = await this.loadModuleByUrl(url, attributes ?? {});
    await this.instantiate(module);
    return module;
  };

  private async resolveSpecifier(specifier: string, parentUrl: string): Promise<string> {
    if (specifier.startsWith('npm:')) {
      await this.install(specifier, specifier);
      return this.generator.resolve(specifier, parentUrl);
    }
    if (isBuiltin(specifier)) return builtinId(specifier);
    if (this.hostModules.has(specifier)) return `host:${specifier}`;
    if (
      (specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')) &&
      (parentUrl.startsWith('file:') || parentUrl.startsWith('http://') || parentUrl.startsWith('https://'))
    ) {
      return normalizeRemoteUrl(new URL(specifier, parentUrl).href);
    }
    if (
      specifier.startsWith('file:') ||
      specifier.startsWith('http://') ||
      specifier.startsWith('https://')
    ) {
      return normalizeRemoteUrl(specifier);
    }
    const target = this.packages[specifier];
    if (target) {
      await this.install(specifier, target);
      return this.generator.resolve(specifier, parentUrl);
    }
    return this.generator.resolve(specifier, parentUrl);
  }

  private install(alias: string, target: string): Promise<void> {
    if (this.installed.has(alias)) return Promise.resolve();
    const run = this.installChain.then(async () => {
      if (this.installed.has(alias)) return;
      await this.generator.install({ alias, target });
      this.installed.add(alias);
    });
    this.installChain = run.catch(() => {});
    return run;
  }

  private loadModuleByUrl(url: string, attributes: ImportAttributes): Promise<vm.Module> {
    if (url.startsWith('node:') || url.startsWith('host:')) {
      return this.loadSpecialModule(url);
    }
    const existing = this.modules.get(url);
    if (existing) return existing;
    const loading = this.fetchModule(url, attributes);
    this.modules.set(url, loading);
    loading.catch(() => {
      if (this.modules.get(url) === loading) this.modules.delete(url);
    });
    return loading;
  }

  private loadSpecialModule(id: string): Promise<vm.Module> {
    const existing = this.specialModules.get(id);
    if (existing) return existing;
    const loading = this.createSpecialModule(id);
    this.specialModules.set(id, loading);
    loading.catch(() => {
      if (this.specialModules.get(id) === loading) this.specialModules.delete(id);
    });
    return loading;
  }

  private async createSpecialModule(id: string): Promise<vm.Module> {
    const spec = id.startsWith('host:') ? id.slice('host:'.length) : id;
    let exportsObject: Record<string, unknown>;
    try {
      exportsObject = hostRequire(spec) as Record<string, unknown>;
    } catch (err) {
      throw new Error(`加载宿主模块失败 (${spec}): ${err instanceof Error ? err.message : String(err)}`);
    }
    const keys = Object.keys(exportsObject).filter(
      (key) => key !== 'default' && key !== '__esModule' && IDENTIFIER_RE.test(key),
    );
    const module = new vm.SyntheticModule(
      ['default', ...keys],
      function () {
        for (const key of keys) this.setExport(key, exportsObject[key]);
        this.setExport('default', exportsObject);
      },
      { identifier: id },
    );
    await module.link(() => {
      throw new Error(`内置模块不能有依赖: ${id}`);
    });
    return module;
  }

  private async fetchModule(url: string, attributes: ImportAttributes): Promise<vm.Module> {
    let text: string;
    let contentType = '';
    if (url.startsWith('file:')) {
      text = await readFile(fileURLToPath(url), 'utf8');
    } else {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`加载模块失败 (${response.status}): ${url}`);
      }
      text = await response.text();
      contentType = response.headers.get('content-type') ?? '';
    }
    if (attributes.type === 'json' || contentType.includes('json') || url.endsWith('.json')) {
      const data = JSON.parse(text);
      const module = new vm.SyntheticModule(
        ['default'],
        function () {
          this.setExport('default', data);
        },
        { identifier: url },
      );
      await module.link(() => {
        throw new Error(`JSON 模块不能有依赖: ${url}`);
      });
      return module;
    }
    if (isTypeScriptUrl(url) || contentType.includes('typescript')) {
      text = stripTypeScriptTypes(text, { mode: 'strip' });
    }
    return this.createModule(text, url);
  }
}
