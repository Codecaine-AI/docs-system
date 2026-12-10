import { extname } from "node:path";

import { foldsTogether, isExcludedDocPath } from "@codecaine-ai/docs-index/paths";
import {
  docsFs,
  DocsFsError,
  isDocsPathRefusal,
  type DocsFs,
  type DocsListedDir,
  type DocsListingWalk,
} from "@codecaine-ai/docs-index/safe-path";

// Port note (S-STRUCT): DocsTreeNode stays a TypeScript type: it refers to itself, and a recursive Schema needs Schema.suspend.
/**
 * Docs tree walker, ported from Spectre apps/data-backend/src/index.ts's
 * `walkDocsDir` so the standalone `GET /api/tree` response is shape-identical
 * to Spectre's `GET /projects/:id/docs/tree` (the docs-viewer's
 * `DocsTreeNode` type — see @codecaine-ai/docs-viewer/client).
 *
 * A directory containing `doc.json` is a DOC NODE (`kind: "bundle"`, label =
 * folder name, path = the bundle folder — exactly what `/api/bundle`
 * accepts). Its doc.json/annotations.json/assets internals are never exposed as
 * tree entries; genuine subdirectories inside it still appear as children,
 * so a bundle can nest other docs. While markdown twins still exist:
 *  - a sibling `.md`/`.mdx` twin sharing the bundle folder's stem is
 *    suppressed (bundle wins), and
 *  - the `index.md(x)` twin INSIDE a bundle folder is suppressed the same
 *    way.
 * Plain markdown files without a bundle keep listing as `kind: "file"`
 * (dot-directories like docs/.drafts stay skipped). Paths the project's
 * codecaine.docs.json `exclude` globs match are skipped with their subtree.
 *
 * One guarded listing per folder (`DocsFs.listingWalk`, the docs-root
 * chokepoint): the walk takes one snapshot of the exclude policy, judges every
 * entry once at its lexical and its canonical location, and locates a child
 * folder from its parent's listing instead of resolving it on disk again. So
 * an entry excluded at its canonical location, or a link that leaves the root,
 * is never listed as a doc, and a link is never walked into: neither one in the
 * listing nor one that took a child folder's place, or an ancestor's, while the
 * walk yielded (the listing checks the child's real path right before it reads
 * it, and the walk skips a child that is no longer at its folder). A folder's own
 * listing says whether it is a bundle; the parent marks the child's kind and
 * suppresses its markdown twin after the recursion, so no child is probed. Leaf
 * I/O (`listChild` and `doc.json` reads) runs concurrently through a bounded
 * limiter (never wrapping recursive calls, so nested directories cannot
 * deadlock). The walk hands the event loop back (setImmediate) once 8 ms have
 * passed since it last did.
 */

export type DocsTreeNode = {
  name: string;
  path: string;
  kind: "dir" | "file" | "bundle";
  /** A bundle's `doc.json` id, when it has one: the id its page names itself by (`doc:<id>`). */
  docId?: string;
  children?: DocsTreeNode[];
};

const ALLOWED_DOC_EXT = new Set([".md", ".markdown", ".mdx"]);
const BUNDLE_FILE = "doc.json";
const YIELD_AFTER_MS = 8;
const WALK_IO_CONCURRENCY = 32;

/** When the walk hands the event loop back: a pending yield when one is due, else undefined. */
export type DocsWalkYield = () => Promise<void> | undefined;

type Limiter = <T>(fn: () => Promise<T>) => Promise<T>;

/** Shared leaf I/O semaphore: bounds peak concurrent fs calls across nested directories without deadlocking. */
function createLimiter(max: number): Limiter {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    active--;
    const wake = queue.shift();
    if (wake) wake();
  };
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const run = () => {
        active++;
        fn().then(
          (value) => {
            next();
            resolve(value);
          },
          (error) => {
            next();
            reject(error);
          },
        );
      };
      if (active < max) run();
      else queue.push(run);
    });
}

// Stays async: no failure of its own; a listing error rejects unchanged, and the tree index retries on it.
/** `yieldIfDue` is the 8 ms pacer unless the caller brings its own (a test that changes the disk while the walk yields). */
export async function walkDocsDir(
  absRoot: string,
  relPath = "",
  exclude?: readonly string[],
  yieldIfDue: DocsWalkYield = pacer(),
): Promise<DocsTreeNode[]> {
  const fs = docsFs(absRoot);
  const walk = fs.listingWalk();
  const limit = createLimiter(WALK_IO_CONCURRENCY);
  const start = await walk.list(relPath);
  const { nodes } = await walkListed({ fs, walk, exclude, yieldIfDue, limit }, start);
  return nodes;
}

export type NormalizedTreeRoot =
  | { readonly ok: true; readonly root: string | null }
  | { readonly ok: false };

/**
 * Validates and normalizes an optional `?root=<prefix>` query parameter for
 * scoped tree reads. Returns `{ ok: true, root: null }` when empty/omitted,
 * `{ ok: false }` when the path contains traversal, dot segments, backslashes,
 * null bytes, or empty inner segments, and `{ ok: true, root: <prefix> }`
 * otherwise (never colliding with a real folder name such as `invalid`).
 */
export function normalizeTreeRoot(raw: string | undefined | null): NormalizedTreeRoot {
  if (raw === undefined || raw === null) return { ok: true, root: null };
  if (raw.includes("\\") || raw.includes("\0")) return { ok: false };
  const trimmed = raw.replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return { ok: true, root: null };
  const parts = trimmed.split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") return { ok: false };
  }
  return { ok: true, root: trimmed };
}

/** Returns only the subtree rooted at `prefix` (matching node or descendants under `prefix/`). */
function sliceTreeByRoot(nodes: readonly DocsTreeNode[], prefix: string): DocsTreeNode[] {
  const out: DocsTreeNode[] = [];
  const prefixSlash = `${prefix}/`;
  for (const node of nodes) {
    const nodePath = node.path.replace(/^\/+|\/+$/g, "");
    if (nodePath === prefix || nodePath.startsWith(prefixSlash)) {
      out.push(node);
    } else if (prefix.startsWith(`${nodePath}/`) && Array.isArray(node.children)) {
      out.push(...sliceTreeByRoot(node.children, prefix));
    }
  }
  return out;
}

/** Drops `kind === "file"` nodes and dirs that contain no bundles. */
function filterDocsOnly(nodes: readonly DocsTreeNode[]): DocsTreeNode[] {
  const out: DocsTreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file") continue;
    const filteredChildren = Array.isArray(node.children) ? filterDocsOnly(node.children) : undefined;
    if (node.kind === "bundle") {
      if (node.children === undefined) {
        out.push(node);
      } else if (filteredChildren && filteredChildren.length > 0) {
        out.push({ ...node, children: filteredChildren });
      } else {
        const { children: _dropped, ...rest } = node;
        out.push(rest);
      }
      continue;
    }
    if (filteredChildren && filteredChildren.length > 0) {
      out.push({ ...node, children: filteredChildren });
    }
  }
  return out;
}

/** Slices `nodes` to an optional `root` subtree prefix and optional `docsOnly` bundle filter. */
export function sliceDocsTree(
  nodes: readonly DocsTreeNode[],
  root: string | null,
  docsOnly: boolean,
): DocsTreeNode[] {
  let out: readonly DocsTreeNode[] = nodes;
  if (root !== null) out = sliceTreeByRoot(out, root);
  if (docsOnly) out = filterDocsOnly(out);
  return out === nodes ? [...nodes] : (out as DocsTreeNode[]);
}

/**
 * Walks ONLY the subtree at `root` (a validated relative prefix) and returns
 * the exact same shape as `sliceDocsTree(await walkDocsDir(absRoot), root, docsOnly)`.
 * Missing, non-directory, or excluded targets return `[]` rather than throwing.
 */
export async function walkScopedDocsDir(
  absRoot: string,
  root: string,
  options: { docsOnly?: boolean; exclude?: readonly string[]; yieldIfDue?: DocsWalkYield } = {},
): Promise<DocsTreeNode[]> {
  const parts = root.split("/");
  // Mirror walkListed's skipped directory names so a scoped read never exposes dotfiles, node_modules, or assets.
  let prefix = "";
  for (const part of parts) {
    if (part.startsWith(".") || part === "node_modules" || part === "assets") return [];
    prefix = prefix ? `${prefix}/${part}` : part;
    if (options.exclude && isExcludedDocPath(prefix, options.exclude)) return [];
  }
  const fs = docsFs(absRoot);
  const walk = fs.listingWalk();
  const limit = createLimiter(WALK_IO_CONCURRENCY);
  let start: DocsListedDir;
  try {
    start = await walk.list(root);
  } catch (error) {
    // Missing, non-directory, or excluded/unlisted target: matches warm sliceTreeByRoot returning [].
    const fsCode = error instanceof DocsFsError ? error.code : (error as NodeJS.ErrnoException | null)?.code;
    if (fsCode === "ENOENT" || fsCode === "ENOTDIR") return [];
    if (isDocsPathRefusal(error)) {
      if (
        error.reason === "excluded" ||
        error.reason === "outside-root" ||
        error.reason === "symlink" ||
        error.reason === "unsafe" ||
        error.reason === "unresolvable"
      ) {
        return [];
      }
    }
    throw error;
  }
  // If `root` itself is a symlink (its canonical location differs from its lexical location),
  // full walkDocsDir would skip it via listChild; match that behavior here.
  if (start.rel !== start.canonicalRel) return [];

  const walked = await walkListed(
    { fs, walk, exclude: options.exclude, yieldIfDue: options.yieldIfDue ?? pacer(), limit },
    start,
  );
  const name = parts[parts.length - 1]!;
  const node: DocsTreeNode = walked.isBundle
    ? {
        name,
        path: root,
        kind: "bundle",
        ...(walked.docId ? { docId: walked.docId } : {}),
        ...(walked.nodes.length > 0 ? { children: walked.nodes } : {}),
      }
    : { name, path: root, kind: "dir", children: walked.nodes };
  return options.docsOnly ? filterDocsOnly([node]) : [node];
}

// Port note (S-STRUCT): Walk stays a TypeScript type: it uses the imported type DocsFs.
type Walk = {
  fs: DocsFs;
  walk: DocsListingWalk;
  /** Explicit globs, when given: the project policy always applies through the listing. */
  exclude: readonly string[] | undefined;
  yieldIfDue: DocsWalkYield;
  limit: Limiter;
};

/** Yields with setImmediate once `YIELD_AFTER_MS` have passed since the last yield (a timer yield costs about 1 ms in Bun). */
function pacer(): DocsWalkYield {
  let last = performance.now();
  return () => {
    if (performance.now() - last < YIELD_AFTER_MS) return undefined;
    return new Promise<void>((resolve) => {
      setImmediate(() => {
        last = performance.now();
        resolve();
      });
    });
  };
}

// Stays async: it yields to the event loop through the caller's Promise pacer; no failure of its own.
async function walkListed(context: Walk, dir: DocsListedDir): Promise<{ nodes: DocsTreeNode[]; isBundle: boolean; docId?: string }> {
  const due = context.yieldIfDue();
  if (due) await due;
  const { exclude, limit } = context;
  const bundleCheck = checkBundleFile(context.fs, dir);
  const isBundle = bundleCheck !== "none";
  const subdirs: Array<{ entry: DocsListedDir["entries"][number]; childRel: string }> = [];
  const markdown: Array<{ name: string; stem: string; path: string }> = [];

  for (const entry of dir.entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const childRel = dir.rel ? `${dir.rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name === "assets") continue;
      if (exclude && isExcludedDocPath(childRel, exclude)) continue;
      subdirs.push({ entry, childRel });
    } else if (entry.isFile()) {
      const ext = extname(entry.name);
      if (!ALLOWED_DOC_EXT.has(ext.toLowerCase())) continue;
      if (exclude && isExcludedDocPath(childRel, exclude)) continue;
      markdown.push({ name: entry.name, stem: entry.name.slice(0, entry.name.length - ext.length), path: childRel });
    }
  }

  const docIdPromise: Promise<string | undefined> = isBundle
    ? limit(() => bundleDocId(context.fs, context.walk, dir, bundleCheck === "direct-file"))
    : Promise.resolve(undefined);

  const childResults = await Promise.all(
    subdirs.map(async ({ entry, childRel }) => {
      const listing = await limit(() => context.walk.listChild(dir, entry));
      // No longer a real folder (replaced, removed or linked since its parent was listed): never read, never a node.
      if (!listing) return null;
      const child = await walkListed(context, listing);
      return { name: entry.name, childRel, child };
    }),
  );

  const dirs: DocsTreeNode[] = [];
  const bundleDirNames = new Set<string>();
  for (const item of childResults) {
    if (!item) continue;
    const { name, childRel, child } = item;
    if (child.isBundle) {
      bundleDirNames.add(name);
      dirs.push({
        name,
        path: childRel,
        kind: "bundle",
        ...(child.docId ? { docId: child.docId } : {}),
        ...(child.nodes.length > 0 ? { children: child.nodes } : {}),
      });
    } else {
      dirs.push({ name, path: childRel, kind: "dir", children: child.nodes });
    }
  }

  // Twins are decided once every child folder's kind is known.
  const files: DocsTreeNode[] = [];
  for (const file of markdown) {
    if (bundleDirNames.has(file.stem)) continue;
    if (isBundle && file.stem === "index") continue;
    files.push({ name: file.name, path: file.path, kind: "file" });
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));
  const docId = await docIdPromise;
  return { nodes: [...dirs, ...files], isBundle, ...(docId ? { docId } : {}) };
}

// Stays async: one guarded read; a missing, refused or unreadable doc.json means no id, never a failed walk.
/** The `id` of the bundle's `doc.json`, so a tree row names the same doc its page does. */
async function bundleDocId(
  fs: DocsFs,
  walk: DocsListingWalk,
  dir: DocsListedDir,
  directFile: boolean,
): Promise<string | undefined> {
  try {
    const raw = directFile
      ? await walk.readChildText(dir, BUNDLE_FILE)
      : await fs.readFile(dir.rel ? `${dir.rel}/${BUNDLE_FILE}` : BUNDLE_FILE, "utf8");
    if (raw === null) return undefined;
    const doc: unknown = JSON.parse(raw);
    const id = typeof doc === "object" && doc !== null ? (doc as { id?: unknown }).id : undefined;
    return typeof id === "string" && id.length > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the listed folder is a bundle, read from its own listing: a
 * `doc.json` entry that is a regular file ("direct-file"), a directory
 * ("probed"), or a link/case-folded spelling verified by `fs.existsSync`.
 */
function checkBundleFile(fs: DocsFs, dir: DocsListedDir): "none" | "direct-file" | "probed" {
  let probe = false;
  for (const entry of dir.entries) {
    if (entry.name === BUNDLE_FILE) {
      if (entry.isFile()) return "direct-file";
      if (entry.isDirectory()) return "probed";
      probe = true;
    } else if (entry.name.length === BUNDLE_FILE.length && foldsTogether(entry.name, BUNDLE_FILE)) {
      probe = true;
    }
  }
  return probe && fs.existsSync(dir.rel ? `${dir.rel}/${BUNDLE_FILE}` : BUNDLE_FILE) ? "probed" : "none";
}

/** Depth-first list of every bundle path in a docs tree (export + tests). */
export function collectBundlePaths(nodes: DocsTreeNode[]): string[] {
  const out: string[] = [];
  for (const node of nodes) {
    if (node.kind === "bundle") out.push(node.path);
    if (node.children) out.push(...collectBundlePaths(node.children));
  }
  return out;
}
