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

const loader = new ModuleLoader((url) => {
  if (files[url]) return files[url];
  throw new Error(`File not found: ${url}`);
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

/*******************************************************************************
 *                                     Git                                     *
 ******************************************************************************/

type ObjectId = string;
type ObjectType = "commit" | "tree" | "blob" | "tag";

type BlobObject = {
  type: "blob";
  id: ObjectId;
  content: string;
};

type TreeEntry = {
  name: string;
  type: "blob" | "tree";
  id: ObjectId;
};

type TreeObject = {
  type: "tree";
  id: ObjectId;
  entries: TreeEntry[];
};

type CommitObject = {
  type: "commit";
  id: ObjectId;
  tree: ObjectId;
  parents: ObjectId[];
  message: string;
};

type TagObject = {
  type: "tag";
  id: ObjectId;
  object: ObjectId;
  tagName: string;
};

type GitObject = BlobObject | TreeObject | CommitObject | TagObject;

type RefName = `refs/${string}`;

type DirectRef = {
  type: "direct";
  name: RefName;
  objectId: ObjectId;
};

type SymbolicRef = {
  type: "symbolic";
  name: "HEAD" | RefName;
  target: RefName;
};

// HEAD -> refs/heads/main -> commit -> tree -> blob
// refs/tags/v1.0 -> commit -> tree -> blob
// refs/tags/v1.0 -> tag -> commit -> tree -> blob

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
