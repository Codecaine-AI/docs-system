import { Database } from "bun:sqlite";
import { dirname, join } from "node:path";
import type { DeltaSpan, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { CanvasDocumentWithLinks } from "./canvas-links";
import { candidateStoredForms, normalizeDocRefPath, rebaseDocRefPath } from "./ref-match";
import { docsFs, docsFsFailure, guardDocsPathEffect } from "./safe-path";
import { Data, Effect, Schema } from "effect"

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
  updated_at TEXT NOT NULL,
  target_doc_path TEXT
);
CREATE INDEX IF NOT EXISTS idx_backlinks_target_path ON backlinks(target_path);
CREATE INDEX IF NOT EXISTS idx_backlinks_source_path ON backlinks(source_path);
`;

export const BacklinkRef = Schema.Struct({
  sourceBlockId: Schema.mutableKey(Schema.String),
  targetKind: Schema.mutableKey(Schema.Literals(["doc", "source"])),
  targetPath: Schema.mutableKey(Schema.String),
  targetSymbol: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  targetLine: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  targetSection: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type BacklinkRef = typeof BacklinkRef.Type

export const BacklinkRow = Schema.Struct({
  sourcePath: Schema.mutableKey(Schema.String),
  sourceBlockId: Schema.mutableKey(Schema.String),
  targetKind: Schema.mutableKey(Schema.Literals(["doc", "source"])),
  targetPath: Schema.mutableKey(Schema.String),
  targetSymbol: Schema.mutableKey(Schema.NullOr(Schema.String)),
  targetLine: Schema.mutableKey(Schema.NullOr(Schema.Number)),
  targetSection: Schema.mutableKey(Schema.NullOr(Schema.String)),
  updatedAt: Schema.mutableKey(Schema.String)
})
export type BacklinkRow = typeof BacklinkRow.Type

/** The backlinks database could not be set up; the connection is closed. */
export class BacklinksDbError extends Data.TaggedError("BacklinksDbError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

function initializeBacklinksDb(db: Database): Effect.Effect<Database, BacklinksDbError> {
  return Effect.try({
    try: () => setUpBacklinksSchema(db),
    catch: (cause) => new BacklinksDbError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
  }).pipe(Effect.onError(() => Effect.sync(() => db.close())));
}

function setUpBacklinksSchema(db: Database): Database {
  db.exec(SCHEMA_SQL);
  const hasDocPath = db.query(
    `SELECT 1 FROM pragma_table_info('backlinks') WHERE name = 'target_doc_path'`,
  );
  if (!hasDocPath.get()) {
    db.transaction(() => {
      if (hasDocPath.get()) return;
      db.exec("ALTER TABLE backlinks ADD COLUMN target_doc_path TEXT");
      const rows = db.query<{ rowid: number; target_path: string }, []>(
        "SELECT rowid, target_path FROM backlinks WHERE target_kind = 'doc'",
      ).all();
      const update = db.prepare("UPDATE backlinks SET target_doc_path = ? WHERE rowid = ?");
      for (const row of rows) update.run(normalizeDocRefPath(row.target_path), row.rowid);
    }).immediate();
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_backlinks_target_doc_path
      ON backlinks(target_doc_path) WHERE target_doc_path IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_backlinks_unkeyed_docs
      ON backlinks(target_doc_path) WHERE target_kind = 'doc' AND target_doc_path IS NULL;
  `);
  return db;
}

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
export const openBacklinksDbEffect = Effect.fn("openBacklinksDb")(function* (dbPathOrDocsRoot: string) {
  if (dbPathOrDocsRoot === ":memory:") {
    return yield* initializeBacklinksDb(new Database(":memory:"));
  }
  const dbPath = backlinksDbPath(dbPathOrDocsRoot);
  // The index lives inside the docs root: its folder and file go through the chokepoint.
  const fs = docsFs(dbPathOrDocsRoot);
  yield* Effect.tryPromise({ try: () => fs.mkdir(dirname(dbPath), { recursive: true }), catch: docsFsFailure("mkdir") });
  const target = yield* guardDocsPathEffect(dbPathOrDocsRoot, dbPath, "write");
  return yield* initializeBacklinksDb(new Database(target.canonical, { create: true }));
});

/** Promise facade of `openBacklinksDbEffect`. */
export async function openBacklinksDb(dbPathOrDocsRoot: string): Promise<Database> {
  return Effect.runPromise(openBacklinksDbEffect(dbPathOrDocsRoot));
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
      target_symbol, target_line, target_section, updated_at, target_doc_path
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ref.targetKind === "doc" ? normalizeDocRefPath(ref.targetPath) : null,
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
  return db.query<StoredBacklinkRow, [string]>(
    `SELECT ${BACKLINK_COLUMNS} FROM backlinks WHERE target_path = ? ORDER BY rowid`,
  ).all(targetPath).map(toBacklinkRow);
}

const BACKLINK_COLUMNS = `source_path, source_block_id, target_kind, target_path,
                          target_symbol, target_line, target_section, updated_at`;

const StoredBacklinkRow = Schema.Struct({
  source_path: Schema.mutableKey(Schema.String),
  source_block_id: Schema.mutableKey(Schema.String),
  target_kind: Schema.mutableKey(Schema.String),
  target_path: Schema.mutableKey(Schema.String),
  target_symbol: Schema.mutableKey(Schema.NullOr(Schema.String)),
  target_line: Schema.mutableKey(Schema.NullOr(Schema.Number)),
  target_section: Schema.mutableKey(Schema.NullOr(Schema.String)),
  updated_at: Schema.mutableKey(Schema.String)
})
type StoredBacklinkRow = typeof StoredBacklinkRow.Type

function toBacklinkRow(row: StoredBacklinkRow): BacklinkRow {
  return {
    sourcePath: row.source_path,
    sourceBlockId: row.source_block_id,
    targetKind: row.target_kind === "doc" ? "doc" : "source",
    targetPath: row.target_path,
    targetSymbol: row.target_symbol,
    targetLine: row.target_line,
    targetSection: row.target_section,
    updatedAt: row.updated_at,
  };
}

/**
 * Returns exact matches first, then legacy aliases of either kind in their
 * historical order, then any additional document matches by canonical path.
 * Each row keeps its raw target path.
 */
export function queryInboundTolerant(db: Database, targetPath: string): BacklinkRow[] {
  const canonical = normalizeDocRefPath(targetPath);
  const forms = [...new Set([targetPath, ...candidateStoredForms(canonical)])];
  const formOrder = new Map(forms.map((form, index) => [form, index]));
  const rows = db.query<StoredBacklinkRow & { target_doc_path: string | null }, string[]>(
    `SELECT ${BACKLINK_COLUMNS}, target_doc_path
     FROM backlinks
     WHERE target_path IN (${forms.map(() => "?").join(", ")})
        OR target_doc_path = ?
        OR (target_kind = 'doc' AND target_doc_path IS NULL)
     ORDER BY rowid`,
  ).all(...forms, canonical);

  // Older writers omit the canonical key even after the schema is upgraded.
  const matches = rows.filter((row) =>
    formOrder.has(row.target_path) ||
    row.target_doc_path !== null ||
    normalizeDocRefPath(row.target_path) === canonical
  );
  matches.sort((a, b) =>
    (formOrder.get(a.target_path) ?? forms.length) - (formOrder.get(b.target_path) ?? forms.length)
  );

  const seen = new Set<string>();
  return matches.map(toBacklinkRow).filter((row) => {
    const key = [
      row.sourcePath,
      row.sourceBlockId,
      row.targetKind,
      row.targetPath,
      row.targetSymbol ?? "",
      row.targetLine ?? "",
      row.targetSection ?? "",
    ].join("::");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The indexed sources inside the folder `folder`: its own doc.json, its child pages and their canvas sidecars. */
export function sourcesInFolder(db: Database, folder: string): string[] {
  return db.query<{ source_path: string }, string[]>(
    "SELECT DISTINCT source_path FROM backlinks WHERE source_path >= ? AND source_path < ?",
  ).all(`${folder}/`, `${folder}0`).map((row) => row.source_path);
}

/** The sources with a doc reference to `docPath` or to a page below it, under any accepted stored spelling. */
export function sourcesLinkingUnder(db: Database, docPath: string): string[] {
  const base = normalizeDocRefPath(docPath);
  // "0" sorts right after "/", so the range holds exactly the paths below `base`.
  const rows = db.query<{ source_path: string; target_path: string }, string[]>(
    `SELECT source_path, target_path FROM backlinks
     WHERE target_kind = 'doc'
       AND (target_doc_path = ? OR (target_doc_path >= ? AND target_doc_path < ?) OR target_doc_path IS NULL)
     ORDER BY rowid`,
  ).all(base, `${base}/`, `${base}0`);
  return [...new Set(rows.filter((row) => rebaseDocRefPath(row.target_path, base, base) !== null).map((row) => row.source_path))];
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
        ...(reference.symbol !== undefined ? { targetSymbol: reference.symbol } : {}),
        ...(reference.line !== undefined ? { targetLine: reference.line } : {}),
        ...(reference.section !== undefined ? { targetSection: reference.section } : {}),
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
      ...(target.symbol !== undefined ? { targetSymbol: target.symbol } : {}),
      ...(target.line !== undefined ? { targetLine: target.line } : {}),
      ...(target.section !== undefined ? { targetSection: target.section } : {}),
    });
  }
  return refs;
}

const WalkFile = Schema.Struct({
  relPath: Schema.mutableKey(Schema.String)
})
type WalkFile = typeof WalkFile.Type

const walkDocsRoot = Effect.fn("walkDocsRoot")(function* (docsRoot: string) {
  const results: WalkFile[] = [];
  // Listings go through the docs-root chokepoint: excluded entries (lexically or
  // at their canonical location) are never listed, links are entries, never folders.
  const fs = docsFs(docsRoot);

  const walk = (dirRel: string): Effect.Effect<void> => Effect.gen(function* () {
    // A folder that cannot be listed is skipped.
    const entries = yield* Effect.tryPromise({ try: () => fs.readdirEntries(dirRel), catch: docsFsFailure("readdir") }).pipe(
      Effect.orElseSucceed(() => []),
    );
    for (const entry of entries) {
      if (entry.name === "node_modules") continue;
      const entryRel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".")) continue;
        yield* walk(entryRel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === "doc.json" || entry.name.endsWith(".canvas.json")) {
        results.push({ relPath: entryRel });
      }
    }
  });

  yield* walk("");
  return results;
});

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
export const rescanAllEffect = Effect.fn("rescanAll")(function* (docsRoot: string, db?: Database) {
  const dbPath = backlinksDbPath(docsRoot);
  const database = db ?? (yield* openBacklinksDbEffect(docsRoot));

  const files = yield* walkDocsRoot(docsRoot);
  const fs = docsFs(docsRoot);

  let sourcesScanned = 0;
  let refsIndexed = 0;

  database.exec("DELETE FROM backlinks");

  for (const file of files) {
    const refs = yield* readSourceRefs(fs, file.relPath);
    if (!refs) continue;
    sourcesScanned += 1;
    if (refs.length === 0) continue;
    upsertForSource(database, file.relPath, refs);
    refsIndexed += refs.length;
  }

  return { dbPath, sourcesScanned, refsIndexed };
});

/** Promise facade of `rescanAllEffect`. */
export async function rescanAll(
  docsRoot: string,
  db?: Database,
): Promise<{ dbPath: string; sourcesScanned: number; refsIndexed: number }> {
  return Effect.runPromise(rescanAllEffect(docsRoot, db));
}

/** A source rescanAll cannot read or parse; it is skipped. */
class UnreadableSource extends Data.TaggedError("UnreadableSource")<{ readonly relPath: string; readonly cause: unknown }> {}

/** One source's refs as rescanAll indexes them; null when it cannot be read or parsed (rescanAll skips it). */
const readSourceRefs = (fs: ReturnType<typeof docsFs>, relPath: string): Effect.Effect<BacklinkRef[] | null> =>
  Effect.gen(function* () {
    const raw = yield* Effect.tryPromise({
      try: () => fs.readFile(relPath, "utf8"),
      catch: (cause) => new UnreadableSource({ relPath, cause }),
    });
    // JSON of another shape has no blocks to walk: it is skipped like JSON that does not parse.
    return yield* Effect.try({
      try: () => {
        const parsed: unknown = JSON.parse(raw);
        return relPath.endsWith(".canvas.json")
          ? extractCanvasRefs(parsed as CanvasDocumentWithLinks)
          : extractDocRefs(parsed as DocDocument);
      },
      catch: (cause) => new UnreadableSource({ relPath, cause }),
    });
  }).pipe(Effect.catchTag("UnreadableSource", () => Effect.succeed(null)));

/** True when rescanAll's walk would index `relPath`: a doc.json or *.canvas.json outside dot folders and node_modules. */
function walkIndexes(relPath: string): boolean {
  const parts = relPath.split("/");
  const name = parts[parts.length - 1]!;
  if (name !== "doc.json" && !name.endsWith(".canvas.json")) return false;
  return parts.every((part, i) => part !== "node_modules" && (i === parts.length - 1 || !part.startsWith(".")));
}

/**
 * Brings the rows of the named sources to what rescanAll would give them and leaves every other source's rows alone.
 * Each `changed` path is parsed again with rescanAll's own per-source code and its rows replaced (none when rescanAll
 * would not index it, or it cannot be read or parsed); each `removed` path loses its rows.
 */
export const rescanSourcesEffect = Effect.fn("rescanSources")(function* (
  docsRoot: string,
  db: Database,
  changed: Iterable<string>,
  removed: Iterable<string>,
) {
  const fs = docsFs(docsRoot);
  for (const path of removed) removeForSource(db, path);
  for (const path of changed) {
    const refs = walkIndexes(path) ? yield* readSourceRefs(fs, path) : null;
    if (refs) upsertForSource(db, path, refs);
    else removeForSource(db, path);
  }
});

/** Promise facade of `rescanSourcesEffect`. */
export async function rescanSources(
  docsRoot: string,
  db: Database,
  changed: Iterable<string>,
  removed: Iterable<string>,
): Promise<void> {
  return Effect.runPromise(rescanSourcesEffect(docsRoot, db, changed, removed));
}
