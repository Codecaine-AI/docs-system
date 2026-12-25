import { foldDocsPath, isExcludedUnderDocsRoot } from "./paths";
import { checkDocsPath, docsFs, docsFsFailure, type DocsFsError } from "./safe-path";
import { Effect, Schema } from "effect"

/**
 * Whole-folder guard for operations that delete, move, rename or merge a doc
 * bundle folder with everything below it.
 *
 * A knowledge-base folder may hold base-shapes record files beside its prose
 * (a Reference's `reference.json` next to `doc.json`, a Place's `entity.json`, a store's
 * `tasks/<slug>.json`). Those records belong to their own flat stores, not to
 * the docs system, so a docs operation must never carry them away. Frozen
 * paths a project excludes (codecaine.docs.json `exclude`) must not move or
 * vanish with an allowed ancestor either, and an allowed subtree must not be
 * moved to where part of it would become excluded. The guard walks the
 * physical subtree through the docs-root chokepoint (safe-path.ts) with lstat
 * semantics (symbolic links are reported, never followed), judges every entry
 * lexically and at its canonical location, and the caller refuses before
 * changing anything.
 */

/** Base-shapes record file names (base-shapes rule 7), plus `task.json`. */
export const RECORD_FILE_NAMES: ReadonlySet<string> = new Set([
  "entity.json",
  "source.json",
  "reference.json",
  "project.json",
  "session.json",
  "task.json",
]);

/**
 * Docs-owned files: a bundle's doc.json, a flat `*.doc.json`, its
 * annotations/proposals sidecars, Canvas and Sequence sidecars, and atomic-write
 * temp files. They are never knowledge-base records, whatever folder holds them.
 */
export function isDocsOwnedFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === "doc.json" ||
    lower.endsWith(".doc.json") ||
    lower === "annotations.json" ||
    lower === "proposals.json" ||
    lower.endsWith(".canvas.json") ||
    lower.endsWith(".sequence.json") ||
    /\.tmp-[0-9a-f-]{36}$/.test(lower)
  );
}

/**
 * True for a docs-root-relative path that names a base-shapes record file:
 * a record file name (entity.json, reference.json, ...) anywhere, or a Task record,
 * which is one `<slug>.json` file directly in a Task store folder named
 * `tasks/` (base-shapes rule 4 and the Stores table). A docs page folder that
 * happens to be named `tasks` is no Task store: its doc.json and docs-owned
 * sidecars are never records, and nothing inside a bundle's `assets/` folder
 * is. A non-docs `<slug>.json` directly in a `tasks/` folder stays a protected
 * Task record even when the folder also holds a doc.json: a refused whole-folder
 * operation is recoverable, a carried-away Task is not.
 */
export function isRecordFilePath(relPath: string): boolean {
  const segments = relPath.replaceAll("\\", "/").split("/").filter(Boolean);
  const name = segments.at(-1);
  if (!name) return false;
  if (RECORD_FILE_NAMES.has(name)) return true;
  if (segments.at(-2) !== "tasks" || !name.toLowerCase().endsWith(".json")) return false;
  if (isDocsOwnedFileName(name)) return false;
  if (segments.slice(0, -2).includes("assets")) return false;
  return true;
}

export const WholeFolderGuardFindings = Schema.Struct({
  /** Record files in the subtree (docs-root-relative). */
  records: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  /** Excluded paths in the subtree (docs-root-relative; the walk stops at each). */
  excluded: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  /** Topmost subtree paths that would become excluded at the destination (destination paths). */
  excludedAtDestination: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String)))
})
export type WholeFolderGuardFindings = typeof WholeFolderGuardFindings.Type

export const WholeFolderGuardResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)), findings: Schema.mutableKey(WholeFolderGuardFindings) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String), findings: Schema.mutableKey(WholeFolderGuardFindings) })])
export type WholeFolderGuardResult = typeof WholeFolderGuardResult.Type

const MAX_LISTED = 20;

function listed(paths: string[]): string {
  const shown = paths.slice(0, MAX_LISTED).join(", ");
  return paths.length > MAX_LISTED ? `${shown}, and ${paths.length - MAX_LISTED} more` : shown;
}

/**
 * Inspects the folder `folderRel` (docs-root-relative) before a whole-folder
 * operation. `destination` is the folder's docs-root-relative destination for
 * a move or rename. Refuses with 409 when the subtree holds a record file and
 * 403 when the subtree holds an excluded path or would put a path under an
 * excluded one at the destination, and 400 when the destination is inside the
 * folder. A missing folder passes (the caller
 * reports its own 404).
 */
export async function guardWholeFolderOperation(
  docsRoot: string,
  folderRel: string,
  options: { operation: string; destination?: string },
): Promise<WholeFolderGuardResult> {
  return Effect.runPromise(guardWholeFolderOperationEffect(docsRoot, folderRel, options));
}

/** `guardWholeFolderOperation` as an Effect: a refusal is a result, a failed listing is a `DocsFsError`. */
export const guardWholeFolderOperationEffect = Effect.fn("guardWholeFolderOperation")(function* (
  docsRoot: string,
  folderRel: string,
  options: { operation: string; destination?: string },
) {
  type Result = WholeFolderGuardResult;
  const folder = folderRel.replaceAll("\\", "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  const destination = options.destination?.replaceAll("\\", "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  const findings: WholeFolderGuardFindings = { records: [], excluded: [], excludedAtDestination: [] };
  const atDestination = (rel: string) =>
    destination === undefined ? undefined : `${destination}${rel.slice(folder.length)}`;

  // The folder and its destination, lexically and at their canonical locations.
  const source = checkDocsPath(docsRoot, folder, "rename-from");
  if (!source.ok) {
    if (source.reason !== "excluded") {
      return { ok: false, status: source.status, detail: `Cannot ${options.operation} ${folder}: ${source.detail}`, findings } satisfies Result as Result;
    }
    findings.excluded.push(folder);
  }
  let destinationCanonical: string | undefined;
  if (destination !== undefined) {
    const target = checkDocsPath(docsRoot, destination, "rename-to");
    if (!target.ok) {
      if (target.reason !== "excluded") {
        return { ok: false, status: target.status, detail: `Cannot ${options.operation} ${folder} to ${destination}: ${target.detail}`, findings } satisfies Result as Result;
      }
      findings.excludedAtDestination.push(destination);
    } else {
      destinationCanonical = target.canonicalRel;
      // The rename refuses this too, but only after the caller made the destination's parent folders.
      if (source.ok && foldDocsPath(target.canonicalRel).startsWith(`${foldDocsPath(source.canonicalRel)}/`)) {
        return { ok: false, status: 400, detail: `Cannot ${options.operation} ${folder} into itself: ${destination}`, findings } satisfies Result as Result;
      }
    }
  }
  const excludedAt = (base: string | undefined, suffix: string) =>
    base !== undefined && isExcludedUnderDocsRoot(docsRoot, `${base}${suffix}`);

  const fs = docsFs(docsRoot);
  const walk = (dirRel: string): Effect.Effect<void, DocsFsError> => Effect.gen(function* () {
    const entries = yield* Effect.tryPromise({ try: () => fs.readdirClassified(dirRel), catch: docsFsFailure("readdir") }).pipe(
      Effect.catchTag("DocsPathRefusedError", () => Effect.sync(() => {
        findings.excluded.push(dirRel);
        return [];
      })),
      Effect.catchIf((error) => error.code === "ENOENT" || error.code === "ENOTDIR", () => Effect.succeed([])),
    );
    for (const item of entries) {
      const rel = item.rel;
      // Judged at the stored names too: a caller's `Places/Area/TASKS` spelling of `places/area/tasks`
      // on a case-insensitive volume still finds the Task records below it.
      if (isRecordFilePath(rel) || isRecordFilePath(item.canonicalRel)) findings.records.push(rel);
      if (item.excluded) {
        findings.excluded.push(rel);
        continue;
      }
      const suffix = rel.slice(folder.length);
      const moved = atDestination(rel);
      if (moved !== undefined && (isExcludedUnderDocsRoot(docsRoot, moved) || excludedAt(destinationCanonical, suffix))) {
        // The topmost path that would land on an excluded one stands for its subtree.
        findings.excludedAtDestination.push(moved);
        continue;
      }
      // Dirent types come from lstat: a symbolic link is an entry, never a folder to enter.
      if (item.entry.isDirectory()) yield* walk(rel);
    }
  });
  if (findings.excluded.length === 0) yield* walk(folder);

  if (findings.excluded.length > 0 || findings.excludedAtDestination.length > 0) {
    const parts = [
      ...(findings.excluded.length ? [`it holds paths this docs project excludes (${listed(findings.excluded)})`] : []),
      ...(findings.excludedAtDestination.length
        ? [`its contents would land on excluded paths (${listed(findings.excludedAtDestination)})`]
        : []),
    ];
    return {
      ok: false,
      status: 403,
      detail: `Cannot ${options.operation} ${folder} as a whole folder: ${parts.join("; ")}.`,
      findings,
    } satisfies Result as Result;
  }
  if (findings.records.length > 0) {
    return {
      ok: false,
      status: 409,
      detail:
        `Cannot ${options.operation} ${folder} as a whole folder: it holds knowledge-base record files ` +
        `(${listed(findings.records)}). Records belong to their own stores; move or remove them with the ` +
        `knowledge-base tools first.`,
      findings,
    } satisfies Result as Result;
  }
  return { ok: true, findings } satisfies Result as Result;
});
