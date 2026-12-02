import { realpathSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { docsFs, type DocsListedDir } from "@codecaine-ai/docs-index/safe-path";
import { extractManagedRefs, holdsManagedRefs, type ManagedRef } from "./managed-refs";

// TODO(port:S-STRUCT) ReferenceLookup stays a TypeScript type: it uses the generic type `Set<string>`.
/**
 * One walk of the corpus: every corpus file, the unresolved references of each reference file, and every
 * symbolic link the walk met. A link is never followed, so it is in neither `files` nor `refs`: each
 * operation refuses the links it would read or change (manage-files.ts) and ignores the rest.
 * The refs' holders are the cache's parsed data: never write through them.
 */
export type ReferenceLookup = { files: Set<string>; refs: Map<string, ManagedRef[]>; links: Set<string> };
export type ReferenceCache = { lookup(): Promise<ReferenceLookup> };

/** Service-owned metadata at the docs root, never corpus (the same names the asset inventory skips). */
const ROOT_SKIPPED = new Set([".index", ".changesets", ".git"]);
// TODO(port:S-STRUCT) Parsed stays a TypeScript type: it uses the imported type ManagedRef.
type Parsed = { size: bigint; mtimeNs: bigint; ino: bigint; refs: ManagedRef[] };

const caches = new Map<string, ReferenceCache>();

/** The reference cache of the docs root at `root`, one per canonical root. */
export function referenceCache(root: string): ReferenceCache {
  const canonical = realpathSync(root);
  let cache = caches.get(canonical);
  if (!cache) caches.set(canonical, (cache = createReferenceCache(canonical)));
  return cache;
}

/**
 * The corpus walk and refusals of tree operations, through one guarded listing per folder.
 * A reference file is parsed again only when its size, mtime or inode changed since the last lookup.
 */
function createReferenceCache(root: string): ReferenceCache {
  const fs = docsFs(root), parsed = new Map<string, Parsed>();
  // TODO(port:A-CALLBACK): refsOf: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  async function refsOf(path: string, abs: string): Promise<ManagedRef[]> {
    // Stat before the read: a write between the two leaves an older key, so the next lookup parses again.
    // A link here took a listed file's place since the listing: refuse it, never follow it.
    const stat = await lstat(abs, { bigint: true });
    if (stat.isSymbolicLink()) throw Error(`Symbolic links are unsupported for corpus management: ${path}`);
    if (!stat.isFile()) throw Error(`Unsupported filesystem entry: ${path}`);
    const known = parsed.get(path);
    if (known && known.size === stat.size && known.mtimeNs === stat.mtimeNs && known.ino === stat.ino) return known.refs;
    let data: unknown;
    try { data = JSON.parse((await fs.readFile(path)).toString()); }
    catch { throw Object.assign(Error(`Malformed JSON: ${path}`), { status: 422 }); }
    const refs = extractManagedRefs(path, data, root);
    parsed.set(path, { size: stat.size, mtimeNs: stat.mtimeNs, ino: stat.ino, refs });
    return refs;
  }
  // TODO(port:A-CALLBACK): lookup: it awaits inside the operand of another await
  return {
    async lookup() {
      const files = new Set<string>(), refs = new Map<string, ManagedRef[]>(), links = new Set<string>(), walk = fs.listingWalk();
      // TODO(port:A-CALLBACK): visit: it uses `visit` where the rule cannot yield an Effect, and a runner must not run inside an Effect
      async function visit(dir: DocsListedDir) {
        for (const entry of dir.entries) {
          if (!dir.rel && ROOT_SKIPPED.has(entry.name)) continue;
          const path = dir.rel ? `${dir.rel}/${entry.name}` : entry.name;
          // Recorded and skipped: a link folder is never entered, a link file never read.
          if (entry.isSymbolicLink()) { links.add(path); continue; }
          if (entry.isDirectory()) {
            // Null: no longer a real folder at its place since the parent was listed.
            const child = await walk.listChild(dir, entry);
            if (child) await visit(child);
          } else if (entry.isFile()) {
            files.add(path);
            if (holdsManagedRefs(path)) refs.set(path, await refsOf(path, join(dir.canonical, entry.name)));
          } else throw Error(`Unsupported filesystem entry: ${path}`);
        }
      }
      await visit(await walk.list(""));
      for (const path of parsed.keys()) if (!refs.has(path)) parsed.delete(path);
      return { files, refs, links };
    },
  };
}
