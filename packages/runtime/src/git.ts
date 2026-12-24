import { Generator } from "@jspm/generator";
import git from "isomorphic-git";
import http from "isomorphic-git/http/node";
import { create } from "node:vfs";
import { SourceTextModule, SyntheticModule, type Module } from "node:vm";

const decoder = new TextDecoder();
const gitdir = "/tmp/repo.git";

type Loader = {
  (ref: string, path: string): Promise<{ oid: string; content: string }>;
  (oid: string): Promise<{ oid: string; content: string }>;
};

export async function createGitLoader(url: string): Promise<Loader> {
  const fs = create().promises;
  await git.init({ fs, gitdir, bare: true });
  const fetched = new Set<string>();

  return async (ref: string, path?: string) => {
    if (path !== undefined) {
      if (!fetched.has(ref)) {
        await git.fetch({
          fs,
          http,
          gitdir,
          url,
          ref,
          singleBranch: true,
          depth: 1,
        });
        fetched.add(ref);
      }

      if (!/^[0-9a-f]{40}$/.test(ref)) {
        ref = await git.resolveRef({
          fs: fs,
          gitdir: gitdir,
          ref: `refs/remotes/origin/${ref}`,
        });
      }
    }

    const { oid, blob } = await git.readBlob({
      fs: fs,
      gitdir,
      oid: ref,
      filepath: path,
    });

    return { oid, content: decoder.decode(blob) };
  }
}

// const load = await createGitLoader("https://github.com/rsooio/platform.git");
// const { oid } = await load("master", "README.md");
// console.log(`Blob OID: ${oid}`);
// const { content } = await load(oid);
// console.log(`Blob Content: ${content}`);

class ModuleGraph {
  private readonly modules = new Map<string, Module>();
  private readonly dependents = new WeakMap<Module, Set<Module>>();

  get(key: string) {
    return this.modules.get(key);
  }

  async init(key: string, module: () => Promise<Module>) {
    if (this.modules.has(key)) return this.modules.get(key)!;
    const mod = await module();
    this.modules.set(key, mod);
    return mod;
  }

  delete(module: Module): void {
    const dependents = this.dependents.get(module);
    this.modules.delete(module.identifier);
    this.dependents.delete(module);
    dependents?.forEach((dependent) => this.delete(dependent));
  }

  addDependent(module: Module, dependent: Module): void {
    this.dependents.getOrInsertComputed(module, () => new Set()).add(dependent);
  }
}

// async function createRuntime(url: string) {
//   const loader = await createGitLoader(url);
//   const generator = new Generator({});
//   const graph = new ModuleGraph();
//   const namespaces = new Map<string, any>();

//   return (hash: string) => ({
//     async reload(url: string) {
//       const module = this.modules.get(url);
//       if (!module) return;

//       const remove = (module: Module) => {
//         const dependents = this.dependents.get(module);
//         this.modules.delete(module.identifier);
//         this.dependents.delete(module);
//         dependents?.forEach(remove);
//       }

//       remove(module);

//       const { namespace } = await this.load(url);
//       if (this.namespaces.has(url)) {
//         Object.setPrototypeOf(this.namespaces.get(url), namespace);
//       }
//     },
//     async import(url: string) {
//       if (this.namespaces.has(url)) return this.namespaces.get(url);
//       const module = await this.load(url);
//       const namespace = Object.create(module.namespace);
//       this.namespaces.set(url, namespace);
//       return namespace;
//     },
//     async load(specifier: string, referrer?: string, eager = false) {
//       if (specifier.startsWith('npm:')) {
//         await generator.install({ alias: specifier, target: specifier });
//       }

//       const url = generator.resolve(specifier, referrer);
//       return graph.init(url, async () => {
//         if (url.startsWith('node:')) {
//           const builtin = await import(url);
//           return new SyntheticModule(
//             Object.keys(builtin),
//             function () {
//               for (const key of Object.keys(builtin)) {
//                 this.setExport(key, builtin[key]);
//               }
//             },
//             { identifier: url },
//           );
//         }

//         const source = await this.readFile(url);
//         const module = new SourceTextModule(source, {
//           identifier: url,
//           initializeImportMeta: (meta) => meta.url = url,
//           importModuleDynamically: (specifier, referrer): Promise<Module> => {
//             return this.load(specifier, referrer.identifier, true);
//           },
//         });
//         this.modules.set(url, module);
//         const requests = module.moduleRequests.map(async ({ specifier }) => {
//           const resolved = await this.load(specifier, url);
//           graph.addDependent(resolved, module);
//           return resolved;
//         });
//         module.linkRequests(await Promise.all(requests));
//         if (eager || referrer === undefined) {
//           module.instantiate();
//           await module.evaluate();
//         }
//         return module;
//       });
//     },
//   });
// }
