import { Database } from "bun:sqlite";
import { dirname, join } from "node:path";
import type { DeltaSpan, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { validateSpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import type { CanvasDocumentWithLinks } from "./canvas-links";
import { candidateStoredForms, normalizeDocRefPath } from "./ref-match";
import { docsFs } from "./safe-path";

/**
 * Backlinks index (TG7.1): a standalone `bun:sqlite` module that tracks,
 * for every doc.json / *.canvas.json "source" file under a docs tree, which
 * SpectreRef targets it points at (doc mentions and canvas links). This
 * module owns only the sqlite storage + extraction; callers (index.ts route
 * handlers, docs-cli) are responsible for deciding WHEN to call these
 * functions (e.g. after a successful bundle write).
 *
 * Zero coupling to the host app's database (Postgres/drizzle) — this is a fully
 * standalone sqlite file that lives at `<docsRoot>/.index/backlinks.db`.
 */

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS backlinks (
  source_path TEXT NOT NULL,
  source_block_id TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_path TEXT NOT NULL,
  target_symbol TEXT,
  target_line INTEGER,
  target_section TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_backlinks_target_path ON backlinks(target_path);
CREATE INDEX IF NOT EXISTS idx_backlinks_source_path ON backlinks(source_path);
`;

export type BacklinkRef = {
  sourceBlockId: string;
  targetKind: "doc" | "source";
  targetPath: string;
  targetSymbol?: string;
  targetLine?: number;
  targetSection?: string;
};

export type BacklinkRow = {
  sourcePath: string;
  sourceBlockId: string;
  targetKind: "doc" | "source";
  targetPath: string;
  targetSymbol: string | null;
  targetLine: number | null;
  targetSection: string | null;
  updatedAt: string;
};

/**
 * Opens the backlinks sqlite database.
 *
 * `dbPathOrDocsRoot` is either:
 *  - the literal string `:memory:` — opened as-is (for tests), or
 *  - a docsRoot directory path — the db is derived as
 *    `<docsRoot>/.index/backlinks.db`, creating the `.index` directory if
 *    it does not yet exist (self-heal: works against a brand-new docsRoot
 *    with no prior index file).
 *
 * Always ensures the `backlinks` table + indexes exist before returning.
 */
export async function openBacklinksDb(dbPathOrDocsRoot: string): Promise<Database> {
  if (dbPathOrDocsRoot === ":memory:") {
    const db = new Database(":memory:");
    db.exec(SCHEMA_SQL);
    return db;
  }
  const dbPath = backlinksDbPath(dbPathOrDocsRoot);
  // The index lives inside the docs root: its folder and file go through the chokepoint.
  const fs = docsFs(dbPathOrDocsRoot);
  await fs.mkdir(dirname(dbPath), { recursive: true });
  const db = new Database(fs.guard(dbPath, "write").canonical, { create: true });
  db.exec(SCHEMA_SQL);
  return db;
}

/** Derives the on-disk backlinks db path for a given docsRoot. */
export function backlinksDbPath(docsRoot: string): string {
  return join(docsRoot, ".index", "backlinks.db");
}

/**
 * Transactionally replaces all backlink rows for `sourcePath` with `refs`
 * (delete-then-insert, atomic).
 */
export function upsertForSource(db: Database, sourcePath: string, refs: BacklinkRef[]): void {
  const deleteStmt = db.prepare(`DELETE FROM backlinks WHERE source_path = ?`);
  const insertStmt = db.prepare(
    `INSERT INTO backlinks (
      source_path, source_block_id, target_kind, target_path,
      target_symbol, target_line, target_section, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const run = db.transaction((rows: BacklinkRef[]) => {
    deleteStmt.run(sourcePath);
    const updatedAt = new Date().toISOString();
    for (const ref of rows) {
      insertStmt.run(
        sourcePath,
        ref.sourceBlockId,
        ref.targetKind,
        ref.targetPath,
        ref.targetSymbol ?? null,
        ref.targetLine ?? null,
        ref.targetSection ?? null,
        updatedAt,
      );
    }
  });
  run(refs);
}

/** Deletes all backlink rows for `sourcePath`. */
export function removeForSource(db: Database, sourcePath: string): void {
  db.prepare(`DELETE FROM backlinks WHERE source_path = ?`).run(sourcePath);
}

/**
 * Returns all backlink rows whose `target_path` exactly matches
 * `targetPath`. No normalization/tolerant matching — exact string match
 * only (that's a separate concern owned elsewhere).
 */
export function queryInbound(db: Database, targetPath: string): BacklinkRow[] {
  const rows = db
    .query(
      `SELECT source_path, source_block_id, target_kind, target_path,
              target_symbol, target_line, target_section, updated_at
       FROM backlinks WHERE target_path = ?`,
    )
    .all(targetPath) as Array<{
    source_path: string;
    source_block_id: string;
    target_kind: string;
    target_path: string;
    target_symbol: string | null;
    target_line: number | null;
    target_section: string | null;
    updated_at: string;
  }>;

  return rows.map((row) => ({
    sourcePath: row.source_path,
    sourceBlockId: row.source_block_id,
    targetKind: row.target_kind === "doc" ? "doc" : "source",
    targetPath: row.target_path,
    targetSymbol: row.target_symbol,
    targetLine: row.target_line,
    targetSection: row.target_section,
    updatedAt: row.updated_at,
  }));
}

/**
 * Tolerant inbound lookup: the index stores `target_path` verbatim (whatever
 * raw string was in the reference at index time — heterogeneous
 * pre-migration forms like `docs/foo/bar.md` coexist with canonical bundle
 * paths), so an exact-match `queryInbound` misses rows stored under an
 * equivalent alias. This helper normalizes `targetPath` to its canonical
 * bundle form (ref-match.ts), queries every accepted stored alias
 * (`candidateStoredForms`) PLUS the verbatim input (so exact `source`-kind
 * targets like repo file paths still hit), and unions the results, deduped
 * on (sourcePath, sourceBlockId, targetPath).
 */
export function queryInboundTolerant(db: Database, targetPath: string): BacklinkRow[] {
  const forms = new Set<string>([
    targetPath,
    ...candidateStoredForms(normalizeDocRefPath(targetPath)),
  ]);
  const seen = new Set<string>();
  const out: BacklinkRow[] = [];
  for (const form of forms) {
    for (const row of queryInbound(db, form)) {
      const key = [
        row.sourcePath,
        row.sourceBlockId,
        row.targetKind,
        row.targetPath,
        row.targetSymbol ?? "",
        row.targetLine ?? "",
        row.targetSection ?? "",
      ].join("::");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(row);
    }
  }
  return out;
}

/**
 * Returns doc-kind inbound references to selected blocks in `targetDocPath`.
 * Doc anchors are stored verbatim by `extractDocRefs`: modern references use
 * `target_section`, while compatible/older producers may use
 * `target_symbol`, so a block id in either column is a match.
 *
 * Passing a non-empty `blockIds` list returns only references anchored to one
 * of those blocks. Passing an empty list returns only unanchored, doc-level
 * references. The latter gives merge-doc callers the doc-level half of their
 * inbound discovery without adding another query API or changing the schema.
 * Path matching is tolerant of every bundle-path alias accepted by
 * `queryInboundTolerant`.
 */
export function queryInboundToBlocks(
  db: Database,
  targetDocPath: string,
  blockIds: string[],
): BacklinkRow[] {
  const ids = new Set(blockIds);
  return queryInboundTolerant(db, targetDocPath).filter((row) => {
    if (row.targetKind !== "doc") return false;
    if (ids.size === 0) {
      return row.targetSection === null && row.targetSymbol === null;
    }
    return (
      (row.targetSection !== null && ids.has(row.targetSection)) ||
      (row.targetSymbol !== null && ids.has(row.targetSymbol))
    );
  });
}

/**
 * Extracts backlink refs from a validated DocDocument: walks every block's
 * `text` delta spans and emits one ref per span with `attributes.reference`.
 */
export function extractDocRefs(document: DocDocument): BacklinkRef[] {
  const refs: BacklinkRef[] = [];
  for (const block of Object.values(document.blocks)) {
    const spans: DeltaSpan[] | undefined = block.text;
    if (!spans) continue;
    for (const span of spans) {
      const reference = span.attributes?.reference;
      if (!reference) continue;
      refs.push({
        sourceBlockId: block.id,
        targetKind: reference.kind,
        targetPath: reference.path,
        targetSymbol: reference.symbol,
        targetLine: reference.line,
        targetSection: reference.section,
      });
    }
  }
  return refs;
}

/**
 * Extracts backlink refs from a validated InteractiveCanvasDocument: walks
 * `canvas.links` (each link carries its own owning `objectId` — see
 * `InteractiveCanvasLink` in interactive-canvas/schema.ts) and emits one ref
 * per link, keyed by that owning object's id.
 */
export function extractCanvasRefs(canvas: CanvasDocumentWithLinks): BacklinkRef[] {
  const refs: BacklinkRef[] = [];
  for (const link of canvas.links ?? []) {
    const target = link.target;
    refs.push({
      sourceBlockId: link.objectId,
      targetKind: target.kind,
      targetPath: target.path,
      targetSymbol: target.symbol,
      targetLine: target.line,
      targetSection: target.section,
    });
  }
  return refs;
}

type WalkFile = { relPath: string };

function excludedDirectory(name: string): boolean {
  return name === "node_modules" || name.startsWith(".");
}

async function walkDocsRoot(docsRoot: string, start = ""): Promise<WalkFile[]> {
  if (start.split("/").some(excludedDirectory)) return [];
  const results: WalkFile[] = [];
  // Listings go through the docs-root chokepoint: excluded entries (lexically or
  // at their canonical location) are never listed, links are entries, never folders.
  const fs = docsFs(docsRoot);

  async function walk(dirRel: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdirEntries(dirRel);
    } catch {
      return;
    }
    for (const entry of entries) {
      const entryRel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (excludedDirectory(entry.name)) continue;
        await walk(entryRel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === "doc.json" || entry.name.endsWith(".canvas.json")) {
        results.push({ relPath: entryRel });
      }
    }
  }

  await walk(start);
  return results;
}

/**
 * Rebuilds the ENTIRE backlinks table from scratch by walking `docsRoot` for
 * every `doc.json` and `*.canvas.json` file (skipping dot-directories such
 * as `.index`/`.drafts`, `node_modules`, and paths the project's `exclude`
 * globs match), extracting refs from each, and
 * replacing the table's full contents. Self-healing: works even when the db
 * file/`.index` directory does not exist yet.
 *
 * Pass an already-open `db` to reuse a connection (e.g. in tests); otherwise
 * this opens (and creates, if needed) `<docsRoot>/.index/backlinks.db`.
 */
export async function rescanAll(
  docsRoot: string,
  db?: Database,
): Promise<{ dbPath: string; sourcesScanned: number; refsIndexed: number }> {
  const dbPath = backlinksDbPath(docsRoot);
  const database = db ?? (await openBacklinksDb(docsRoot));

  const files = await walkDocsRoot(docsRoot);
  const fs = docsFs(docsRoot);

  let sourcesScanned = 0;
  let refsIndexed = 0;

  database.exec("DELETE FROM backlinks");

  for (const file of files) {
    const refs = await readSourceRefs(fs, file.relPath);
    if (!refs) continue;
    sourcesScanned += 1;
    if (refs.length === 0) continue;
    upsertForSource(database, file.relPath, refs);
    refsIndexed += refs.length;
  }

  return { dbPath, sourcesScanned, refsIndexed };
}

/** One source's refs as rescanAll indexes them; null when it cannot be read or parsed (rescanAll skips it). */
async function readSourceRefs(fs: ReturnType<typeof docsFs>, relPath: string): Promise<BacklinkRef[] | null> {
  let raw: string;
  try {
    raw = await fs.readFile(relPath, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return relPath.endsWith(".canvas.json")
    ? extractCanvasRefs(parsed as CanvasDocumentWithLinks)
    : extractDocRefs(parsed as DocDocument);
}

/** Refreshes outbound rows after a bundle move, including sources missing from the old index. */
export async function rescanMovedSources(docsRoot: string, db: Database, from: string, to: string): Promise<void> {
  const fs = docsFs(docsRoot);
  const sources = new Map<string, BacklinkRef[]>();
  for (const { relPath } of await walkDocsRoot(docsRoot, to)) {
    // A malformed carried file must not turn a successful rename into a move error.
    const refs = await readSourceRefs(fs, relPath).catch(() => null);
    sources.set(relPath, (refs ?? []).filter((ref) =>
      typeof ref.sourceBlockId === "string" && validateSpectreRef({
        kind: ref.targetKind,
        path: ref.targetPath,
        symbol: ref.targetSymbol ?? undefined,
        line: ref.targetLine ?? undefined,
        section: ref.targetSection ?? undefined,
      }).ok
    ));
  }

  db.transaction(() => {
    // In SQLite's default binary collation, '0' immediately follows '/'. Bound the
    // range to descendants only so sibling names and SQL wildcard characters are safe.
    db.query("DELETE FROM backlinks WHERE source_path >= ? AND source_path < ?").run(`${from}/`, `${from}0`);
    for (const [path, refs] of sources) upsertForSource(db, path, refs);
  })();
}

/** True when rescanAll's walk would index `relPath`: a doc.json or *.canvas.json outside dot folders and node_modules. */
function walkIndexes(relPath: string): boolean {
  const parts = relPath.split("/");
  const name = parts[parts.length - 1]!;
  if (name !== "doc.json" && !name.endsWith(".canvas.json")) return false;
  return !parts.slice(0, -1).some(excludedDirectory);
}

/**
 * Brings the rows of the named sources to what rescanAll would give them and leaves every other source's rows alone.
 * Each `changed` path is parsed again with rescanAll's own per-source code and its rows replaced (none when rescanAll
 * would not index it, or it cannot be read or parsed); each `removed` path loses its rows.
 */
export async function rescanSources(
  docsRoot: string,
  db: Database,
  changed: Iterable<string>,
  removed: Iterable<string>,
): Promise<void> {
  const fs = docsFs(docsRoot);
  for (const path of removed) removeForSource(db, path);
  for (const path of changed) {
    const refs = walkIndexes(path) ? await readSourceRefs(fs, path) : null;
    if (refs) upsertForSource(db, path, refs);
    else removeForSource(db, path);
  }
}
