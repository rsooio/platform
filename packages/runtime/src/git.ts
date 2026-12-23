import git from "isomorphic-git";
import http from "isomorphic-git/http/node";
import { create } from "node:vfs";

const fs = create().promises;
const gitdir = "/tmp/repo.git";
const ref = "master";

await git.init({ fs, gitdir, bare: true });
await git.fetch({
  fs,
  http,
  gitdir,
  url: "https://github.com/rsooio/platform.git",
  ref,
  singleBranch: true,
  depth: 1,
});

// console.log(await fs.readdir("/tmp/repo.git", { recursive: true }));
const commitOid = await git.resolveRef({
  fs,
  gitdir,
  ref: `refs/remotes/origin/${ref}`,
});
const { blob, oid } = await git.readBlob({
  fs,
  gitdir,
  oid: commitOid,
  filepath: "README.md",
});

const decoder = new TextDecoder();
console.log(`Blob OID: ${oid}`);
console.log(`Blob Content: ${decoder.decode(blob)}`);
