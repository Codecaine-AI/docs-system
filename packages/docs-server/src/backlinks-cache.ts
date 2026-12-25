import { canonicalDocsRoot } from "./draft-locks";
import type { Database } from "bun:sqlite";
import { posix } from "node:path";

import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import {
  extractCanvasRefs,
  extractDocRefs,
  openBacklinksDb,
  rescanAll,
  rescanSources,
  upsertForSource,
} from "@codecaine-ai/docs-index/backlinks";
import { isExcludedOnDiskUnderDocsRoot } from "@codecaine-ai/docs-index/paths";

/**
 * Backlinks index cache: one bun:sqlite connection per docs root
 * (`<docsRoot>/.index/backlinks.db`). Indexing is best-effort from every
 * save path — a failure here must NEVER fail the underlying doc/canvas save
 * (the indexers below swallow + log only).
 *
 * Hosts that build/rescan the index themselves (e.g. the standalone serve
 * app's boot-time `rescanAll`, with its read-only-tree in-memory fallback)
 * can `primeBacklinksDb` so every consumer — the backlinks read route AND
 * the best-effort save-path indexers — shares that same connection.
 */

const backlinksDbByDocsRoot = new Map<string, Promise<Database>>();

// Stays async: a cached Promise; a failed open rejects, a failed scan does not.
/** Opens the root's index. An empty one gets one full scan before its first use, so it never answers empty for pages
 * that hold links. One transaction: a scan that stops part way leaves the index empty, and the next open scans again. */
async function openFilledDb(docsRoot: string): Promise<Database> {
  const db = await openBacklinksDb(docsRoot);
  if (db.query("SELECT 1 FROM backlinks LIMIT 1").get()) return db;
  try {
    db.exec("BEGIN");
    await rescanAll(docsRoot, db);
    db.exec("COMMIT");
  } catch (error) {
    if (db.inTransaction) db.exec("ROLLBACK");
    console.error(`[backlinks] first scan of ${docsRoot} failed:`, error);
  }
  return db;
}

export function getBacklinksDb(docsRoot: string): Promise<Database> {
  const key = canonicalDocsRoot(docsRoot);
  const cached = backlinksDbByDocsRoot.get(key);
  if (cached) return cached;

  const pending = openFilledDb(docsRoot);
  backlinksDbByDocsRoot.set(key, pending);
  void pending.catch(() => {
    if (backlinksDbByDocsRoot.get(key) === pending) backlinksDbByDocsRoot.delete(key);
  });
  return pending;
}

/** True when a backlinks db for `docsRoot` is open or opening. */
export function hasBacklinksDb(docsRoot: string): boolean {
  return backlinksDbByDocsRoot.has(canonicalDocsRoot(docsRoot));
}

/** Registers an externally-opened backlinks db for `docsRoot` (see module doc). */
export function primeBacklinksDb(docsRoot: string, db: Promise<Database>): void {
  const key = canonicalDocsRoot(docsRoot);
  backlinksDbByDocsRoot.set(key, db);
  // A failed open is never cached: the next read opens again (a write fence that came back during the open, say).
  void db.catch(() => {
    if (backlinksDbByDocsRoot.get(key) === db) backlinksDbByDocsRoot.delete(key);
  });
}

// Stays async: best-effort and never fails; save paths fire it without waiting.
/**
 * Best-effort backlinks upsert for a doc bundle save. `docPath` is the
 * bundle's doc.json file path relative to docsRoot (e.g.
 * "00-foundation/10-purpose/doc.json"), matching rescanAll's convention: a
 * flat "<name>.doc.json" page is not indexed.
 * Never throws — index failures are logged and swallowed so a broken/locked
 * index can never fail a document save.
 */
export async function indexDocSourceBestEffort(
  docsRoot: string,
  docPath: string,
  doc: DocDocument,
): Promise<void> {
  if (posix.basename(docPath).toLowerCase() !== "doc.json") return;
  const sourcePath = posix.join(posix.dirname(docPath), "doc.json");
  try {
    // An excluded source (lexically or at its canonical location) is not part of
    // the corpus and never enters the index.
    if (isExcludedOnDiskUnderDocsRoot(docsRoot, sourcePath)) return;
    const database = await getBacklinksDb(docsRoot);
    upsertForSource(database, sourcePath, extractDocRefs(doc));
  } catch (error) {
    console.error(`[backlinks] failed to index doc source ${sourcePath}:`, error);
  }
}

// Stays async: best-effort and never fails; save paths fire it without waiting.
/** Best-effort backlinks upsert for a canvas sidecar save. */
export async function indexCanvasSourceBestEffort(
  docsRoot: string,
  sourcePath: string,
  canvas: unknown,
): Promise<void> {
  try {
    if (isExcludedOnDiskUnderDocsRoot(docsRoot, sourcePath)) return;
    const database = await getBacklinksDb(docsRoot);
    upsertForSource(database, sourcePath, extractCanvasRefs(canvas as InteractiveCanvasDocument));
  } catch (error) {
    console.error(`[backlinks] failed to index canvas source ${sourcePath}:`, error);
  }
}

// Stays async: best-effort and never fails, like the indexers above.
/** Best-effort: reads the `changed` sources from disk again and drops the rows of the `removed` ones. */
export async function reindexSourcesBestEffort(docsRoot: string, changed: string[], removed: string[]): Promise<void> {
  try {
    await rescanSources(docsRoot, await getBacklinksDb(docsRoot), changed, removed);
  } catch (error) {
    console.error(`[backlinks] failed to reindex ${[...changed, ...removed].join(", ")}:`, error);
  }
}
