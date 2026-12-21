import vm from 'node:vm';
import { Generator } from '@jspm/generator';
import type { GeneratorOptions } from '@jspm/generator';

export interface NetworkRuntimeOptions {
  baseUrl?: string;
  defaultProvider?: string;
  env?: string[];
  cache?: boolean | 'offline';
}

export interface EvaluateOptions {
  identifier?: string;
}

type ImportAttributes = Record<string, string | undefined>;

export class NetworkRuntime {
  private readonly generator: Generator;
  private readonly baseUrl: URL;
  private readonly modules = new Map<string, Promise<vm.Module>>();
  private readonly installed = new Set<string>();
  private installChain: Promise<void> = Promise.resolve();

  constructor(options: NetworkRuntimeOptions = {}) {
    this.baseUrl = new URL(options.baseUrl ?? 'app:///');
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
    if (specifier.startsWith('npm:')) await this.install(specifier);
    return this.generator.resolve(specifier, parentUrl);
  }

  private install(specifier: string): Promise<void> {
    if (this.installed.has(specifier)) return Promise.resolve();
    const run = this.installChain.then(async () => {
      if (this.installed.has(specifier)) return;
      await this.generator.install({ alias: specifier, target: specifier });
      this.installed.add(specifier);
    });
    this.installChain = run.catch(() => {});
    return run;
  }

  private loadModuleByUrl(url: string, attributes: ImportAttributes): Promise<vm.Module> {
    const existing = this.modules.get(url);
    if (existing) return existing;
    const loading = this.fetchModule(url, attributes);
    this.modules.set(url, loading);
    loading.catch(() => {
      if (this.modules.get(url) === loading) this.modules.delete(url);
    });
    return loading;
  }

  private async fetchModule(url: string, attributes: ImportAttributes): Promise<vm.Module> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`加载模块失败 (${response.status}): ${url}`);
    }
    const text = await response.text();
    const contentType = response.headers.get('content-type') ?? '';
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
    return this.createModule(text, url);
  }
}
