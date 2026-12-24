import { SourceTextModule, type Module } from "node:vm";

type LoaderOptions = {
  load: (specifier: string, referrer?: string) => Promise<Module | string>;
  resolve: (specifier: string, referrer?: string) => Promise<string>;
}

function createLoader(options: LoaderOptions) {
  const modules = new Map<string, Module>();
  const dependents = new WeakMap<Module, Set<Module>>();

  function dispose(module: Module) {
    const deps = dependents.get(module);
    modules.delete(module.identifier);
    dependents.delete(module);
    deps?.forEach(dispose);
  }

  async function load(specifier: string, referrer?: string, eager = false) {
    const url = await options.resolve(specifier, referrer);
    let module = await options.load(url, referrer);
    if (typeof module === "string") {
      module = new SourceTextModule(module, {
        identifier: url,
        initializeImportMeta: (meta) => meta.url = url,
        importModuleDynamically: (specifier, referrer): Promise<Module> => {
          return load(specifier, referrer.identifier, true);
        },
      });
      modules.set(url, module);
      if (module instanceof SourceTextModule) {
        const requests = module.moduleRequests.map(async ({ specifier }) => {
          const resolved = await load(specifier, module.identifier);
          dependents.getOrInsertComputed(resolved, () => new Set()).add(module);
          return resolved;
        });
      }
    }
  }
}
