/**
 * Codebase docs in a knowledge base: the Codebase entity files, their docs folders and the replica that their code
 * links resolve against.
 *
 * A knowledge base keeps each Codebase as an entity file `<place>/codebases/<slug>/entity.json` with
 * `type: "codebase"`, an `ent_` id and the repo fields `path` (relative to the workspace that holds the knowledge
 * base, such as `codebases/lascari-ai/knowledge-system`) and `defaultBranch`. The Codebase's docs are the folder
 * `<place>/codebases/<slug>/docs` of the knowledge base project. A Place is `areas/<a>`, `areas/<a>/areas/<s>` or
 * `infrastructure/<i>`. While the entity keeps `docsRoot`, its docs still live in the repo (`<path>/<docsRoot>`).
 *
 * A code link (`reference.kind === "source"`) on a page in a Codebase's docs folder names a repo-relative path. It
 * resolves against the replica of the linked repo: `<codebase workspace>/<path>` on the default branch. The
 * codebase workspace is CODECAINE_DOCS_CODEBASE_WORKSPACE, else the folder that holds the knowledge root (on the
 * central server, /Volumes/Services-NVMe holds both knowledge-base/ and the codebases/ replica).
 */
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, posix, resolve, sep } from "node:path";
import { Data, Effect, Schema } from "effect"

/** Two entity files of one knowledge base hold the same Codebase id. */
export class DuplicateCodebaseIdError extends Data.TaggedError("DuplicateCodebaseIdError")<{
  readonly id: string;
  readonly message: string;
}> {}

/** CODECAINE_DOCS_CODEBASE_WORKSPACE is set to a path that is not absolute. */
export class CodebaseWorkspaceError extends Data.TaggedError("CodebaseWorkspaceError")<{ readonly message: string }> {}

/** The knowledge root marker: a folder that holds it is a knowledge base. */
export const KNOWLEDGE_ROOT_MARKER = ".knowledge-root.json";
/** The folder of a Place that holds its Codebase entity folders. */
export const CODEBASE_ENTITY_FOLDER = "codebases";
/** The docs folder inside a Codebase entity folder. */
export const CODEBASE_DOCS_FOLDER = "docs";
const ENTITY_FILE = "entity.json";

/** An `ent_` id: the shape of every knowledge-base entity id. */
export const isEntityId = (value: unknown): value is string => typeof value === "string" && /^ent_[A-Za-z0-9]{6,64}$/.test(value);

export const CodebaseDocs = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  title: Schema.mutableKey(Schema.NullOr(Schema.String)),
  /** The entity folder, relative to the knowledge root: `<place>/codebases/<slug>`. */
  entityFolder: Schema.mutableKey(Schema.String),
  /** The docs folder, relative to the knowledge root: `<entityFolder>/docs`. */
  docsFolder: Schema.mutableKey(Schema.String),
  /** The repo path relative to the codebase workspace, or null when the Codebase names none. */
  repoPath: Schema.mutableKey(Schema.NullOr(Schema.String)),
  defaultBranch: Schema.mutableKey(Schema.NullOr(Schema.String)),
  repoUrl: Schema.mutableKey(Schema.NullOr(Schema.String)),
  /** Set while the docs still live in the repo (`<repoPath>/<docsRoot>`): a git-owned Codebase. */
  docsRoot: Schema.mutableKey(Schema.NullOr(Schema.String))
})
export type CodebaseDocs = typeof CodebaseDocs.Type

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const signature = (path: string) => {
  try {
    const s = statSync(path);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return "missing";
  }
};
const folders = (abs: string): string[] => {
  try {
    return readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
  } catch {
    return [];
  }
};

/** True when `folder` holds a knowledge root marker. */
export const isKnowledgeRoot = (folder: string) => {
  try {
    return statSync(join(folder, KNOWLEDGE_ROOT_MARKER)).isFile();
  } catch {
    return false;
  }
};

/** The Place folders that can own Codebases, relative to the root, with every folder read to find them. */
function placeFolders(root: string, read: string[]): string[] {
  const out: string[] = [];
  read.push(join(root, "areas"), join(root, "infrastructure"));
  for (const area of folders(join(root, "areas"))) {
    out.push(`areas/${area}`);
    read.push(join(root, "areas", area), join(root, "areas", area, "areas"));
    for (const sub of folders(join(root, "areas", area, "areas"))) {
      out.push(`areas/${area}/areas/${sub}`);
      read.push(join(root, "areas", area, "areas", sub));
    }
  }
  for (const infra of folders(join(root, "infrastructure"))) {
    out.push(`infrastructure/${infra}`);
    read.push(join(root, "infrastructure", infra));
  }
  return out;
}

// Port note (S-STRUCT): CodebaseScan stays a TypeScript type: it uses the generic type `Map<string, CodebaseDocs>`.
export type CodebaseScan = {
  root: string;
  byId: Map<string, CodebaseDocs>;
  /** Ids held by more than one entity file: each lookup of one refuses. */
  duplicates: Map<string, string[]>;
  /** Every folder and file the scan read, with its mtime and size: a change to any of them changes the result. */
  signatures: Map<string, string>;
};

/** Reads every Codebase entity file under `root`. Synchronous and bounded: about 2 stats per Place and Codebase. */
export function scanCodebases(root: string): CodebaseScan {
  const read: string[] = [];
  const byId = new Map<string, CodebaseDocs>();
  const duplicates = new Map<string, string[]>();
  for (const place of placeFolders(root, read)) {
    const codebases = join(root, place, CODEBASE_ENTITY_FOLDER);
    read.push(codebases);
    for (const slug of folders(codebases)) {
      const file = join(codebases, slug, ENTITY_FILE);
      read.push(join(codebases, slug), file);
      let entity: Record<string, unknown>;
      try {
        entity = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      if (!entity || typeof entity !== "object" || entity.type !== "codebase" || !isEntityId(entity.id)) continue;
      const entityFolder = `${place}/${CODEBASE_ENTITY_FOLDER}/${slug}`;
      const docs: CodebaseDocs = {
        id: entity.id,
        title: text(entity.title),
        entityFolder,
        docsFolder: `${entityFolder}/${CODEBASE_DOCS_FOLDER}`,
        repoPath: text(entity.path),
        defaultBranch: text(entity.defaultBranch),
        repoUrl: text(entity.repoUrl),
        docsRoot: text(entity.docsRoot),
      };
      const first = byId.get(docs.id);
      if (first) duplicates.set(docs.id, [...(duplicates.get(docs.id) ?? [first.entityFolder]), entityFolder]);
      else byId.set(docs.id, docs);
    }
  }
  const signatures = new Map<string, string>();
  for (const path of read) signatures.set(path, signature(path));
  return { root, byId, duplicates, signatures };
}

/**
 * The Codebase index of each knowledge root, cached. A cached scan is reused while every folder and entity file it
 * read is unchanged (one stat each), and `invalidate` drops it, so the docs server's rescan reads the entity files
 * again.
 */
export function createCodebaseIndex() {
  const scans = new Map<string, CodebaseScan>();
  const fresh = (scan: CodebaseScan) => [...scan.signatures].every(([path, sig]) => signature(path) === sig);
  function scanOf(root: string): CodebaseScan {
    const key = resolve(root);
    const cached = scans.get(key);
    if (cached && fresh(cached)) return cached;
    const scan = scanCodebases(key);
    scans.set(key, scan);
    return scan;
  }
  const lookupEffect = (root: string, id: string): Effect.Effect<CodebaseDocs | undefined, DuplicateCodebaseIdError> =>
    Effect.suspend(() => {
      const scan = scanOf(root);
      const twice = scan.duplicates.get(id);
      // The folders are knowledge-root-relative: a remote client never sees the server's disk layout.
      if (twice) {
        return Effect.fail(
          new DuplicateCodebaseIdError({
            id,
            message: `Codebase ${id} is in ${twice.length} entity folders of the knowledge base: ${twice.join(", ")}. Keep one.`,
          }),
        );
      }
      return Effect.succeed(scan.byId.get(id));
    });
  return {
    scan: scanOf,
    /** The Codebase with this id under `root`, undefined when none, or an error for an id two entity files hold. */
    lookup(root: string, id: string): CodebaseDocs | undefined {
      return Effect.runSync(lookupEffect(root, id));
    },
    /** `lookup` as an Effect that fails with `DuplicateCodebaseIdError`. */
    lookupEffect,
    /** The Codebase whose docs folder holds the page at `pagePath` (knowledge-root-relative), or undefined. */
    forPage(root: string, pagePath: string): CodebaseDocs | undefined {
      // One form for every spelling the bundle loader accepts: no ./ or empty segments, no leading or trailing /.
      const path = posix.normalize(pagePath.replaceAll("\\", "/").replace(/^\/+/, "")).replace(/^(\.\/)+/, "").replace(/\/+$/, "");
      if (path === ".." || path.startsWith("../")) return undefined;
      for (const docs of scanOf(root).byId.values()) if (path === docs.docsFolder || path.startsWith(`${docs.docsFolder}/`)) return docs;
      return undefined;
    },
    /** Drops the cached scan of one root, or of every root. */
    invalidate(root?: string) {
      if (root === undefined) scans.clear();
      else scans.delete(resolve(root));
    },
  };
}
// Port note (S-ALIAS): CodebaseIndex stays a TypeScript type: it uses the generic type `ReturnType<typeof createCodebaseIndex>`.
export type CodebaseIndex = ReturnType<typeof createCodebaseIndex>;

/** The folder that Codebase `path` values are relative to: CODECAINE_DOCS_CODEBASE_WORKSPACE, else the knowledge root's parent. */
export function codebaseWorkspaceEffect(
  knowledgeRoot: string,
  env: Record<string, string | undefined> = process.env,
): Effect.Effect<string, CodebaseWorkspaceError> {
  return Effect.suspend(() => {
    const set = env.CODECAINE_DOCS_CODEBASE_WORKSPACE?.trim();
    if (set) {
      if (!isAbsolute(set)) {
        return Effect.fail(new CodebaseWorkspaceError({ message: "CODECAINE_DOCS_CODEBASE_WORKSPACE must be an absolute path" }));
      }
      return Effect.succeed(resolve(set));
    }
    return Effect.succeed(dirname(resolve(knowledgeRoot)));
  });
}

/** Sync facade of `codebaseWorkspaceEffect`: throws `CodebaseWorkspaceError`. */
export function codebaseWorkspace(knowledgeRoot: string, env: Record<string, string | undefined> = process.env): string {
  return Effect.runSync(codebaseWorkspaceEffect(knowledgeRoot, env));
}

/**
 * The replica checkout of a Codebase, or why there is none. The entity's repo path must name a folder inside the
 * codebase workspace with no symlink on the way: an entity file is data, so it never aims git anywhere else.
 */
export function replicaCheckout(knowledgeRoot: string, codebase: CodebaseDocs, env: Record<string, string | undefined> = process.env): { checkout: string } | { problem: string } {
  return Effect.runSync(replicaCheckoutEffect(knowledgeRoot, codebase, env));
}

/** `replicaCheckout` as an Effect; fails with `CodebaseWorkspaceError`. */
export function replicaCheckoutEffect(
  knowledgeRoot: string,
  codebase: CodebaseDocs,
  env: Record<string, string | undefined> = process.env,
): Effect.Effect<{ checkout: string } | { problem: string }, CodebaseWorkspaceError> {
  return codebaseWorkspaceEffect(knowledgeRoot, env).pipe(Effect.map((workspace) => replicaCheckoutIn(workspace, codebase)));
}

function replicaCheckoutIn(workspace: string, codebase: CodebaseDocs): { checkout: string } | { problem: string } {
  const repoPath = codebase.repoPath;
  if (!repoPath) return { problem: `Codebase ${codebase.id} names no repo path` };
  const parts = repoPath.replaceAll("\\", "/").split("/").filter((part) => part !== "" && part !== ".");
  if (isAbsolute(repoPath) || parts.length === 0 || parts.includes("..")) return { problem: `Codebase ${codebase.id} has a repo path outside the codebase workspace` };
  let real: string;
  try {
    real = realpathSync(workspace);
  } catch {
    return { problem: `The codebase workspace of Codebase ${codebase.id} is not on this machine` };
  }
  let at = real;
  for (const part of parts) {
    at = join(at, part);
    let info;
    try {
      info = lstatSync(at);
    } catch {
      return { problem: `The replica ${repoPath} is not on this machine` };
    }
    if (info.isSymbolicLink()) return { problem: `The replica path ${repoPath} goes through a symlink, which the check never follows` };
    if (!info.isDirectory()) return { problem: `The replica ${repoPath} is not a folder` };
  }
  return at === real || at.startsWith(real + sep) ? { checkout: at } : { problem: `The replica ${repoPath} is outside the codebase workspace` };
}

// Port note (S-STRUCT): ReplicaTree stays a TypeScript type: it uses the generic type `Set<string>`.
/** One branch tree of a replica: every file and folder path at that commit. */
export type ReplicaTree = { checkout: string; branch: string; commit: string; paths: Set<string> };

/** git could not be started or read; the caller sees `ok: false`. */
class GitRunFailed extends Data.TaggedError("GitRunFailed")<{ readonly cause: unknown }> {}

function git(checkout: string, args: string[]): Effect.Effect<{ ok: boolean; out: string }> {
  return Effect.tryPromise({
    try: async () => {
      const proc = Bun.spawn(["git", "-C", checkout, ...args], { stdout: "pipe", stderr: "ignore", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
      const out = await new Response(proc.stdout).text();
      return { ok: (await proc.exited) === 0, out };
    },
    catch: (cause) => new GitRunFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => ({ ok: false, out: "" })));
}

/**
 * The replica trees, cached by commit: a lookup costs one `git rev-parse`, and the tree is listed again only when
 * the default branch moved.
 */
export function createReplicaTrees() {
  const trees = new Map<string, ReplicaTree>();
  /** The tree of `branch` in `checkout`, or the reason it cannot be read. The local branch first, then origin's. */
  const treeEffect = Effect.fn("ReplicaTrees.tree")(function* (checkout: string, branch: string) {
      let commit: string | null = null;
      let ref = branch;
      for (const candidate of [branch, `origin/${branch}`]) {
        const parsed = yield* git(checkout, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
        if (parsed.ok && parsed.out.trim()) {
          commit = parsed.out.trim();
          ref = candidate;
          break;
        }
      }
      type TreeRead = { tree: ReplicaTree } | { problem: string };
      if (!commit) return { problem: `The replica has no branch ${branch} (is it a git checkout?)` } satisfies TreeRead as TreeRead;
      const key = `${checkout}\0${branch}`;
      const cached = trees.get(key);
      if (cached?.commit === commit) return { tree: cached } satisfies TreeRead as TreeRead;
      const listed = yield* git(checkout, ["ls-tree", "-r", "-t", "--name-only", "-z", commit]);
      if (!listed.ok) return { problem: `The replica cannot list ${ref}` } satisfies TreeRead as TreeRead;
      const tree: ReplicaTree = { checkout, branch: ref, commit, paths: new Set(listed.out.split("\0").filter(Boolean)) };
      trees.set(key, tree);
      return { tree } satisfies TreeRead as TreeRead;
  });
  return {
    /** Promise facade of `treeEffect`. */
    tree: (checkout: string, branch: string): Promise<{ tree: ReplicaTree } | { problem: string }> =>
      Effect.runPromise(treeEffect(checkout, branch)),
    treeEffect,
  };
}
// Port note (S-ALIAS): ReplicaTrees stays a TypeScript type: it uses the generic type `ReturnType<typeof createReplicaTrees>`.
export type ReplicaTrees = ReturnType<typeof createReplicaTrees>;

/** A code link target as a tree path: no leading ./ or /, no trailing /, and a #L12 anchor dropped. */
export function codeLinkTreePath(target: string): string {
  return target.replaceAll("\\", "/").replace(/#.*$/, "").replace(/^(\.\/)+/, "").replace(/^\/+/, "").replace(/\/+$/, "");
}

/** True when the tree holds the code link's file or folder. */
export const treeHas = (tree: ReplicaTree, target: string) => {
  const path = codeLinkTreePath(target);
  return path === "" || tree.paths.has(path);
};

/** One code link of a page. */
export const CodeLink = Schema.Struct({
  blockId: Schema.mutableKey(Schema.String),
  path: Schema.mutableKey(Schema.String)
})
export type CodeLink = typeof CodeLink.Type
/** A code link that the replica default branch does not have. */
export const MissingCodeLink = Schema.Struct({
  ...CodeLink.fields,
  reason: Schema.mutableKey(Schema.String)
})
export type MissingCodeLink = typeof MissingCodeLink.Type

/**
 * True for a code link that names no path inside the repo: an absolute path (into the knowledge base or another
 * repo), a home path, or one whose `..` leaves the repo. The repo tree can never hold it, so the check lists it
 * apart, as `outside`, and it never fails the page.
 */
export function leavesRepo(target: string): boolean {
  const path = target.replaceAll("\\", "/").replace(/#.*$/, "");
  if (path.startsWith("/") || path.startsWith("~") || /^[a-zA-Z]:\//.test(path)) return true;
  const normal = posix.normalize(path);
  return normal === ".." || normal.startsWith("../");
}
/**
 * The code link check of one page in a Codebase's docs folder. `checked: false` when the page is in no Codebase's
 * docs folder (undefined is returned instead), or its replica cannot be read: then `reason` says why, and no link
 * is reported missing.
 */
export const CodeLinkReport = Schema.Union([Schema.Struct({ codebase: Schema.mutableKey(Schema.String), checked: Schema.mutableKey(Schema.Literal(true)), replica: Schema.mutableKey(Schema.String), branch: Schema.mutableKey(Schema.String), commit: Schema.mutableKey(Schema.String), links: Schema.mutableKey(Schema.Number), missing: Schema.mutableKey(Schema.mutable(Schema.Array(MissingCodeLink))), outside: Schema.mutableKey(Schema.mutable(Schema.Array(CodeLink))) }), Schema.Struct({ codebase: Schema.mutableKey(Schema.String), checked: Schema.mutableKey(Schema.Literal(false)), reason: Schema.mutableKey(Schema.String), links: Schema.mutableKey(Schema.Number), missing: Schema.mutableKey(Schema.mutable(Schema.Tuple([]))), outside: Schema.mutableKey(Schema.mutable(Schema.Array(CodeLink))) })])
export type CodeLinkReport = typeof CodeLinkReport.Type

/**
 * Checks the code links of the page at `pagePath` (knowledge-root-relative) against the replica of its Codebase's
 * repo on the default branch. undefined when `knowledgeRoot` is no knowledge root or the page is in no Codebase's
 * docs folder: such a page keeps the repo-relative check of its own project.
 */
export async function checkCodeLinks(
  index: CodebaseIndex,
  trees: ReplicaTrees,
  knowledgeRoot: string,
  pagePath: string,
  links: readonly CodeLink[],
  env: Record<string, string | undefined> = process.env,
): Promise<CodeLinkReport | undefined> {
  return Effect.runPromise(checkCodeLinksEffect(index, trees, knowledgeRoot, pagePath, links, env));
}

/** `checkCodeLinks` as an Effect; fails with `CodebaseWorkspaceError` for a relative CODECAINE_DOCS_CODEBASE_WORKSPACE. */
export const checkCodeLinksEffect = Effect.fn("checkCodeLinks")(function* (
  index: CodebaseIndex,
  trees: ReplicaTrees,
  knowledgeRoot: string,
  pagePath: string,
  links: readonly CodeLink[],
  env: Record<string, string | undefined> = process.env,
) {
  type Report = CodeLinkReport | undefined;
  if (!isKnowledgeRoot(knowledgeRoot)) return undefined satisfies Report as Report;
  const codebase = index.forPage(knowledgeRoot, pagePath);
  if (!codebase) return undefined satisfies Report as Report;
  // Paths are relative to the codebase workspace in every reply: a remote client never sees the server's disk layout.
  const outside = links.filter((link) => leavesRepo(link.path));
  const inRepo = links.filter((link) => !leavesRepo(link.path));
  const found = yield* replicaCheckoutEffect(knowledgeRoot, codebase, env);
  if ("problem" in found) return { codebase: codebase.id, checked: false, reason: `${found.problem}, so its code links are not checked on this machine.`, links: links.length, missing: [], outside } satisfies Report as Report;
  const branch = codebase.defaultBranch ?? "main";
  const read = yield* trees.treeEffect(found.checkout, branch);
  if ("problem" in read) return { codebase: codebase.id, checked: false, reason: `${read.problem}. Code links are not checked on this machine.`, links: links.length, missing: [], outside } satisfies Report as Report;
  const { tree } = read;
  const replica = codebase.repoPath as string;
  const missing = inRepo
    .filter((link) => !treeHas(tree, link.path))
    .map((link) => ({ ...link, reason: `${link.path} is not on ${tree.branch} of the replica ${replica} (commit ${tree.commit.slice(0, 12)}).` }));
  return { codebase: codebase.id, checked: true, replica, branch: tree.branch, commit: tree.commit, links: links.length, missing, outside } satisfies Report as Report;
});
