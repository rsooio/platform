import { Generator } from "@jspm/generator";
import { Module, SourceTextModule, SyntheticModule } from "node:vm";

export class ModuleLoader {
  private readonly readFile: (url: string) => string | Promise<string>;
  private readonly generator = new Generator({});
  private readonly modules = new Map<string, Module>();
  private readonly dependents = new WeakMap<Module, Set<Module>>();
  private readonly namespaces = new Map<string, any>();

  constructor(readFile: (url: string) => string | Promise<string>) {
    this.readFile = readFile;
  }

  async reload(url: string) {
    const module = this.modules.get(url);
    if (!module) return;

    const remove = (module: Module) => {
      const dependents = this.dependents.get(module);
      this.modules.delete(module.identifier);
      this.dependents.delete(module);
      dependents?.forEach(remove);
    }

    remove(module);

    const { namespace } = await this.load(url);
    if (this.namespaces.has(url)) {
      Object.setPrototypeOf(this.namespaces.get(url), namespace);
    }
  }

  async import(url: string) {
    if (this.namespaces.has(url)) return this.namespaces.get(url);
    const module = await this.load(url);
    const namespace = Object.create(module.namespace);
    this.namespaces.set(url, namespace);
    return namespace;
  }

  private async load(specifier: string, referrer?: string, eager = false) {
    if (specifier.startsWith('npm:')) {
      await this.generator.install({ alias: specifier, target: specifier });
    }

    const url = this.generator.resolve(specifier, referrer);
    if (this.modules.has(url)) return this.modules.get(url)!;

    if (url.startsWith('node:')) {
      const builtin = await import(url);
      const module = new SyntheticModule(
        Object.keys(builtin),
        function () {
          for (const key of Object.keys(builtin)) {
            this.setExport(key, builtin[key]);
          }
        },
        { identifier: url },
      );
      this.modules.set(url, module);
      return module;
    }

    const source = await this.readFile(url);
    const module = new SourceTextModule(source, {
      identifier: url,
      initializeImportMeta: (meta) => meta.url = url,
      importModuleDynamically: (specifier, referrer): Promise<Module> => {
        return this.load(specifier, referrer.identifier, true);
      },
    });
    this.modules.set(url, module);
    const requests = module.moduleRequests.map(async ({ specifier }) => {
      const resolved = await this.load(specifier, url);
      this.dependents.getOrInsertComputed(resolved, () => new Set()).add(module);
      return resolved;
    });
    module.linkRequests(await Promise.all(requests));
    if (eager || referrer === undefined) {
      module.instantiate();
      await module.evaluate();
    }
    return module;
  }
}

type Loader = {
  load(url: string, eager?: boolean): Promise<Module>;
  reload(url: string): Promise<Module>;
}

type ModuleInit = (
  this: ModuleInit,
  specifier: string,
  referrer?: string,
  // eager?: boolean,
) => Promise<Module>

class TestLoader {
  private readonly load: (url: string) => Promise<Module>;
  private readonly modules = new Map<string, Module>();
  private readonly dependents = new WeakMap<Module, Set<Module>>();

  constructor(load: (url: string) => Promise<Module>) {
    this.load = load;
  }

  async import(url: string) {
    // ref + file url -> hash
    if (this.modules.has(url)) return this.modules.get(url)!;
    const mod = await this.load(url);
    this.modules.set(url, mod);
    return mod;
  }

  async reload(url: string) {
    const remove = (module: Module) => {
      const dependents = this.dependents.get(module);
      this.modules.delete(module.identifier);
      this.dependents.delete(module);
      dependents?.forEach(remove);
    }
    remove(module);
    return this.import(url);
  }
}

type Init = (specifier: string, referrer?: string) => Promise<Module | string>;

function createLoader(init: Init) {
  const modules = new Map<string, Module>();
  const dependents = new WeakMap<Module, Set<Module>>();

  function dispose(module: Module) {
    const deps = dependents.get(module);
    modules.delete(module.identifier);
    dependents.delete(module);
    deps?.forEach(dispose);
  }

  // async function init(specifier: string, referrer?: string) {
  //   const module = await _init(specifier, referrer);
  //   modules.set(module.identifier, module);
  //   if (module instanceof SourceTextModule) {
  //     const requests = module.moduleRequests.map(async ({ specifier }) => {
  //       const resolved = await init(specifier, module.identifier);
  //       dependents.getOrInsertComputed(resolved, () => new Set()).add(module);
  //       return resolved;
  //     });
  //     module.linkRequests(await Promise.all(requests));
  //   }
  //   return module;
  // }

  async function load(specifier: string, referrer?: string, eager = false) {
    if (modules.has(url)) return modules.get(url)!;
    let module = await init(url);
    if (typeof module === 'string') {
      module = new SourceTextModule(module, {
        identifier: url,
        initializeImportMeta: (meta) => meta.url = url,
        importModuleDynamically: (specifier, referrer): Promise<Module> => {
          return load(specifier, referrer.identifier, true)
        },
      });
      modules.set(url, module);
    }
    if (module instanceof SourceTextModule) {
      module.instantiate();
      await module.evaluate();
    }
    return module;
  }

  async function reload(url: string) {
    if (modules.has(url)) dispose(modules.get(url)!);
    return this.load(url);
  }

  return { load, reload };
}

// function createLoader(_init: ModuleInit) {
//   const modules = new Map<string, Module>();
//   const dependents = new WeakMap<Module, Set<Module>>();

//   function dispose(module: Module) {
//     const deps = dependents.get(module);
//     modules.delete(module.identifier);
//     dependents.delete(module);
//     deps?.forEach(dispose);
//   }

//   async function init(specifier: string, referrer?: string) {
//     const module = await _init(specifier, referrer);
//     modules.set(module.identifier, module);
//     if (module instanceof SourceTextModule) {
//       const requests = module.moduleRequests.map(async ({ specifier }) => {
//         const resolved = await init(specifier, module.identifier);
//         dependents.getOrInsertComputed(resolved, () => new Set()).add(module);
//         return resolved;
//       });
//       module.linkRequests(await Promise.all(requests));
//     }
//     return module;
//   }

//   async function load(url: string): Promise<Module> {
//     if (modules.has(url)) return modules.get(url)!;
//     const module = await init(url);
//     if (module instanceof SourceTextModule) {
//       module.instantiate();
//       await module.evaluate();
//     }
//     return module;
//   }

//   async function reload(url: string) {
//     if (modules.has(url)) dispose(modules.get(url)!);
//     return this.load(url);
//   }

//   return { load, reload };
// }

const files: Record<string, string> = {
  "file:///demo.ts": `
  import { log } from "node:console"
  import("./xxx.ts").then((mod) => mod.xxx());
  console.log("demo loaded");
  `,
  "file:///xxx.ts": `
  console.log("xxx loaded");
  export function xxx() {
    console.log("xxx");
  }
  `,
  "file:///a.ts": `
  import { b } from "./b.ts";
  export const a = 1;
  // console.log("a loaded", b);
  Promise.resolve().then(() => console.log("a loaded", b));
  `,
  "file:///b.ts": `
  import { a } from "./a.ts";
  export const b = 2;
  Promise.resolve().then(() => console.log("b loaded", a));
  `,
}

// const loader = new ModuleLoader((url) => {
//   if (files[url]) return files[url];
//   throw new Error(`File not found: ${url}`);
// });


const generator = new Generator({});
const loader = createLoader(async function (url) {
  if (url.startsWith('npm:')) {
    await generator.install({ alias: url, target: url });
  }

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

  const source = await this.readFile(url);
  return new SourceTextModule(source, {
    identifier: url,
    initializeImportMeta: (meta) => meta.url = url,
    importModuleDynamically: (specifier, referrer): Promise<Module> => {
      return this(specifier, referrer.identifier, true);
    },
  });
});

const module = await loader.import("file:///a.ts");

await loader.reload("file:///b.ts");

// const module = await moduleLoader.import("file:///xxx.ts");
// module.xxx();

// files["file:///xxx.ts"] = `
// console.log("xxx reloaded");
// export function xxx() {
//   console.log("reloaded");
// }
// `;

// await moduleLoader.reload("file:///xxx.ts");
// module.xxx();

// dev: file name -> module
// commit: hash -> module

/*

on dev, use file name as module identifier if file changed

 */

type Repository = {
  // name -> path -> hash
  refs: Record<string, Record<string, string>>;
  // hash -> content
  objects: Record<string, string>;

  getHash(ref: string, path: string): Promise<string | undefined>;
  getObject(hash: string): Promise<string | undefined>;
}
