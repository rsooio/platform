import { Generator } from "@jspm/generator";
import { registerHooks } from "node:module";
import { Module, SourceTextModule, SyntheticModule } from "node:vm";

interface ModuleGraph {
  init(identifier: string, factory: () => Promise<Module>): Promise<Module>;
  dispose(identifier: string): void;
  dependents(identifier: string): Set<Module>;
}

type LoaderOptions = {
  graph: ModuleGraph;
  resolve: (specifier: string, referrer?: string) => Promise<string>;
  load: (url: string) => Promise<Module>;
}

export class ModuleLoader {
  private readonly options: LoaderOptions;

  constructor(options: LoaderOptions) {
    this.options = options;
  }

  async reload(url: string) {
    this.options.graph.dispose(url);
    return this.load(url);
  }

  async load(specifier: string, referrer?: string, eager = false) {
    const identifier = await this.options.resolve(specifier, referrer);
    if (identifier.startsWith('node:')) {
      const builtin = await import(identifier);
      return new SyntheticModule(
        Object.keys(builtin),
        function () {
          for (const key of Object.keys(builtin)) {
            this.setExport(key, builtin[key]);
          }
        },
        { identifier },
      );
    }

    // return this.options.graph.init(identifier, async () => {
    //   const module = await this.options.load(identifier);
    //   if (module instanceof SourceTextModule) {
    //     const requests = module.moduleRequests.map(async ({ specifier }) => {
    //       const resolved = await this.load(specifier, url);
    //       this.options.graph.dependents(resolved.identifier).add(module);
    //       return resolved;
    //     });
    //     module.linkRequests(await Promise.all(requests));
    //     if (eager || referrer === undefined) {
    //       module.instantiate();
    //       await module.evaluate();
    //     }
    //   }
    //   return module;
    // });
  }

  private async link(module: SourceTextModule) {}
}

const loader = new ModuleLoader({
  async load(url) {
    if (url.startsWith('node:')) {
      const builtin = await import(url);
      return new SyntheticModule(
        Object.keys(builtin),
        function () {
          for (const key of Object.keys(builtin)) {
            this.setExport(key, builtin[key]);
          }
        },
        { identifier: url },
      );
    }

    const source = await this.options.readFile(url);
    const module = new SourceTextModule(source, {
      identifier: url,
      initializeImportMeta: (meta) => meta.url = url,
      importModuleDynamically: (specifier, referrer): Promise<Module> => {
        return this.load(specifier, referrer.identifier, true);
      },
    });
  },
});
