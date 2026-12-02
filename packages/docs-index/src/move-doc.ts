import { dirname, join, relative, resolve, sep } from "node:path";
import type { Database } from "bun:sqlite";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { CanvasDocumentWithLinks } from "./canvas-links";
import {
  extractCanvasRefs,
  extractDocRefs,
  queryInboundTolerant,
  removeForSource,
  upsertForSource,
  type BacklinkRow,
} from "./backlinks";
import { normalizeDocRefPath, rewriteDocRefPath, sameDocRef } from "./ref-match";
import { isSafeRelativePath, resolveDocBundleJsonPath } from "./paths";
import { checkDocsPath, docsFs, isDocsPathRefusal } from "./safe-path";
import { guardWholeFolderOperation } from "./subtree-guard";
import { Schema } from "effect"

/**
 * Move-doc (D27, CP7 TG7.2): moves a doc bundle folder and rewrites every
 * inbound reference that pointed at its old path — both delta `reference`
 * spans in other doc.json bundles and `links[].target` entries in canvas
 * sidecars — through the SAME save boundaries normal edits use
 * (`applyDocOpsToBundle` for docs, a caller-supplied canvas writer for
 * canvases), so hash preconditions and validation stay identical to a normal
 * save. Non-atomic by design (v1): the folder move happens first, then each
 * inbound source is patched one at a time with a fresh hash read. If a
 * later source's patch fails, the move and any already-rewritten sources are
 * NOT rolled back — the returned summary's `failures[]` surfaces exactly
 * which sources didn't get rewritten so the caller (or a human) can re-run
 * `docs links check` / fix up manually. This tradeoff is accepted for v1;
 * documented here per the checkpoint brief.
 */

export const MoveDocFailure = Schema.Struct({
  sourcePath: Schema.mutableKey(Schema.String),
  reason: Schema.mutableKey(Schema.String)
})
export type MoveDocFailure = typeof MoveDocFailure.Type

export const MoveDocResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)), moved: Schema.mutableKey(Schema.Struct({ fromPath: Schema.mutableKey(Schema.String), toPath: Schema.mutableKey(Schema.String) })), rewrittenSources: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))), failures: Schema.mutableKey(Schema.mutable(Schema.Array(MoveDocFailure))) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) })])
export type MoveDocResult = typeof MoveDocResult.Type

/** Injected (rather than imported) so tests can wrap/instrument the doc-ops
 * save boundary without touching index.ts's real implementation. */
export type ApplyDocOpsFn = (
  docsRoot: string,
  path: string,
  ops: DocOp[],
  expectedHash: string | undefined,
  projectId: string,
) => Promise<
  | { ok: true; doc: DocDocument; hash: string; patchId: string; inverse: DocOp[] }
  | { ok: false; status: number; detail: string; current_hash?: string; expected_hash?: string; issues?: unknown }
>;

/** Reads a doc bundle and the content hash a later write must send. */
export type LoadDocFn = (
  docsRoot: string,
  path: string,
) => Promise<{ ok: true; doc: DocDocument; hash: string } | { ok: false; detail: string }>;

export type LoadCanvasFn = (
  docsRoot: string,
  canvasRelPath: string,
) => Promise<{ ok: true; canvas: CanvasDocumentWithLinks } | { ok: false; reason: string }>;

export type SaveCanvasFn = (
  docsRoot: string,
  canvasRelPath: string,
  canvas: CanvasDocumentWithLinks,
) => Promise<{ ok: true } | { ok: false; reason: string }>;

/** True when `sourcePath` (an index row's source_path) names a canvas sidecar. */
function isCanvasSourcePath(sourcePath: string): boolean {
  return sourcePath.toLowerCase().endsWith(".canvas.json");
}

/** Strips a trailing `/doc.json` to get the bundle path a doc source_path indexes under. */
function bundlePathFromDocSource(sourcePath: string): string {
  return sourcePath.replace(/\/doc\.json$/i, "");
}

// TODO(port:S-STRUCT) MoveDocDeps stays a TypeScript type: it uses ApplyDocOpsFn, which stays a TypeScript type.
export type MoveDocDeps = {
  applyDocOps: ApplyDocOpsFn;
  loadDoc: LoadDocFn;
  loadCanvas: LoadCanvasFn;
  saveCanvas: SaveCanvasFn;
  /** Open backlinks db handle (caller owns lifecycle/closing). */
  backlinksDb: Database;
  projectId: string;
};

/**
 * Rewrites every delta `reference` span across a doc's blocks whose path
 * tolerantly matches `fromPath`, returning the `updateBlock` ops needed (one
 * per affected block — a block can have multiple matching spans, all
 * rewritten in a single op) or `null` if nothing in the doc matched.
 */
function buildDocRewriteOps(doc: DocDocument, fromPath: string, toPath: string): DocOp[] | null {
  const ops: DocOp[] = [];
  for (const block of Object.values(doc.blocks)) {
    if (!block.text) continue;
    let changed = false;
    const nextText = block.text.map((span) => {
      const reference = span.attributes?.reference;
      if (!reference || reference.kind !== "doc" || !sameDocRef(reference.path, fromPath)) {
        return span;
      }
      changed = true;
      return {
        ...span,
        attributes: {
          ...span.attributes,
          reference: {
            ...reference,
            path: rewriteDocRefPath(reference.path, fromPath, toPath),
          },
        },
      };
    });
    if (changed) {
      ops.push({ type: "updateBlock", blockId: block.id, text: nextText });
    }
  }
  return ops.length > 0 ? ops : null;
}

/** Rewrites every canvas link whose target tolerantly matches `fromPath`. Mutates a shallow copy. */
function buildCanvasRewrite(
  canvas: CanvasDocumentWithLinks,
  fromPath: string,
  toPath: string,
): { changed: boolean; canvas: CanvasDocumentWithLinks } {
  let changed = false;
  const links = (canvas.links ?? []).map((link) => {
    if (link.target.kind !== "doc" || !sameDocRef(link.target.path, fromPath)) return link;
    changed = true;
    return {
      ...link,
      target: { ...link.target, path: rewriteDocRefPath(link.target.path, fromPath, toPath) },
    };
  });
  return { changed, canvas: changed ? { ...canvas, links } : canvas };
}

// TODO(port:A-FN): moveDocBundle: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/**
 * Moves a doc bundle folder from `fromPath` to `toPath` (both docs-root
 * relative bundle paths) and rewrites every inbound reference discovered via
 * the backlinks index. See module doc for the non-atomicity tradeoff.
 */
export async function moveDocBundle(
  docsRoot: string,
  fromPath: string,
  toPath: string,
  deps: MoveDocDeps,
): Promise<MoveDocResult> {
  if (!isSafeRelativePath(fromPath) || !isSafeRelativePath(toPath)) {
    return { ok: false, status: 400, detail: "fromPath and toPath must be safe relative paths." };
  }
  const canonicalFrom = normalizeDocRefPath(fromPath);
  const canonicalTo = normalizeDocRefPath(toPath);
  if (canonicalFrom === canonicalTo) {
    return { ok: false, status: 400, detail: "fromPath and toPath resolve to the same bundle." };
  }

  // Reuse the shared bundle resolver for docs-root confinement (resolves
  // before comparing against the root) instead of a local re-implementation;
  // the bundle DIR is its doc.json's dirname.
  const fromJsonAbs = resolveDocBundleJsonPath(docsRoot, canonicalFrom);
  const toJsonAbs = resolveDocBundleJsonPath(docsRoot, canonicalTo);
  if (!fromJsonAbs || !toJsonAbs) {
    return { ok: false, status: 400, detail: "Path escapes the docs directory." };
  }
  const fromAbs = dirname(fromJsonAbs);
  const toAbs = dirname(toJsonAbs);
  // Every filesystem access goes through the docs-root chokepoint (safe-path.ts).
  const fs = docsFs(docsRoot);
  if (!(await fs.exists(fromJsonAbs))) {
    return { ok: false, status: 404, detail: `No doc bundle found at ${fromPath}` };
  }
  if (await fs.lexists(toAbs)) {
    return { ok: false, status: 409, detail: `A path already exists at ${toPath}` };
  }
  // The rename and the folder it lands in, at their canonical locations, before any change.
  const preflight = fs.preflight([
    { path: fromAbs, intent: "rename-from" },
    { path: toAbs, intent: "rename-to" },
    { path: dirname(toAbs), intent: "mkdir" },
  ]);
  if (!preflight.ok) return { ok: false, status: preflight.status, detail: preflight.detail };
  // The rename carries the whole physical folder: refuse before it when the
  // folder holds a knowledge-base record file or an excluded path, or when
  // part of it would land on an excluded path.
  const rootAbs = resolve(docsRoot);
  const guard = await guardWholeFolderOperation(docsRoot, relative(rootAbs, fromAbs).split(sep).join("/"), {
    operation: "move",
    destination: relative(rootAbs, toAbs).split(sep).join("/"),
  });
  if (!guard.ok) return { ok: false, status: guard.status, detail: guard.detail };

  // Discover every inbound reference under any accepted on-disk alias, and
  // preflight every source a rewrite would write BEFORE the move: a stale
  // index row may name a source that is excluded now, or that a symbolic link
  // carries into an excluded folder or out of the docs root. Such a source is
  // never read or written; it is reported as a failure.
  const inbound = queryInboundTolerant(deps.backlinksDb, canonicalFrom);

  const rewrittenSources: string[] = [];
  const failures: MoveDocFailure[] = [];

  // Group by source so a source with multiple matching rows is patched once.
  const bySource = new Map<string, BacklinkRow[]>();
  for (const row of inbound) {
    const list = bySource.get(row.sourcePath) ?? [];
    list.push(row);
    bySource.set(row.sourcePath, list);
  }
  // Sources that lived INSIDE the moved bundle (the bundle's own doc.json,
  // nested bundles, its canvas sidecars) are physically renamed along with
  // the folder — rewriting them at their OLD path would 404. Rewrite them at
  // their NEW location instead, and re-home their index rows under the new
  // source path so no stale rows linger.
  const plannedSources: Array<{ sourcePath: string; effectiveSourcePath: string; movedWithBundle: boolean }> = [];
  for (const sourcePath of bySource.keys()) {
    const movedWithBundle = sourcePath.startsWith(`${canonicalFrom}/`);
    const effectiveSourcePath = movedWithBundle
      ? `${canonicalTo}${sourcePath.slice(canonicalFrom.length)}`
      : sourcePath;
    const writeTarget = isCanvasSourcePath(effectiveSourcePath)
      ? effectiveSourcePath
      : `${bundlePathFromDocSource(effectiveSourcePath)}/doc.json`;
    const checked = checkDocsPath(docsRoot, writeTarget, "write");
    if (!checked.ok) {
      failures.push({ sourcePath: effectiveSourcePath, reason: checked.detail });
      continue;
    }
    plannedSources.push({ sourcePath, effectiveSourcePath, movedWithBundle });
  }

  // 1. Move the bundle folder (the chokepoint re-checks both ends, and every
  //    descendant against the exclusion policy, at the system call).
  try {
    await fs.mkdir(dirname(toAbs), { recursive: true });
    await fs.rename(fromAbs, toAbs);
  } catch (error) {
    if (isDocsPathRefusal(error)) return { ok: false, status: error.status, detail: error.message };
    throw error;
  }

  // 2. Rewrite every inbound reference.
  for (const { sourcePath, effectiveSourcePath, movedWithBundle } of plannedSources) {
    if (isCanvasSourcePath(effectiveSourcePath)) {
      // Re-checked right before the read and the write (the adapters go through the chokepoint too).
      const recheck = checkDocsPath(docsRoot, effectiveSourcePath, "write");
      if (!recheck.ok) {
        failures.push({ sourcePath: effectiveSourcePath, reason: recheck.detail });
        continue;
      }
      const loaded = await deps.loadCanvas(docsRoot, effectiveSourcePath);
      if (!loaded.ok) {
        failures.push({ sourcePath: effectiveSourcePath, reason: loaded.reason });
        continue;
      }
      const { changed, canvas } = buildCanvasRewrite(loaded.canvas, canonicalFrom, canonicalTo);
      if (!changed) continue;
      const saved = await deps.saveCanvas(docsRoot, effectiveSourcePath, canvas);
      if (!saved.ok) {
        failures.push({ sourcePath: effectiveSourcePath, reason: saved.reason });
        continue;
      }
      rewrittenSources.push(effectiveSourcePath);
      if (movedWithBundle) removeForSource(deps.backlinksDb, sourcePath);
      upsertForSource(deps.backlinksDb, effectiveSourcePath, extractCanvasRefs(canvas));
      continue;
    }

    // Doc source: sourcePath from the index is the bundle's doc.json file
    // path (e.g. "10-system-design/00-overview/doc.json"); applyDocOps takes
    // a bundle path, so strip the trailing /doc.json.
    const bundlePath = bundlePathFromDocSource(effectiveSourcePath);
    const recheck = checkDocsPath(docsRoot, `${bundlePath}/doc.json`, "write");
    if (!recheck.ok) {
      failures.push({ sourcePath: effectiveSourcePath, reason: recheck.detail });
      continue;
    }
    // A fresh read and its hash for every source. The rewrite sends that hash,
    // so a concurrent edit after the read gets 409 and lands in failures[].
    const current = await deps.loadDoc(docsRoot, bundlePath);
    if (!current.ok) {
      failures.push({ sourcePath: effectiveSourcePath, reason: current.detail });
      continue;
    }
    const ops = buildDocRewriteOps(current.doc, canonicalFrom, canonicalTo);
    if (!ops) continue;
    const applied = await deps.applyDocOps(docsRoot, bundlePath, ops, current.hash, deps.projectId);
    if (!applied.ok) {
      failures.push({ sourcePath: effectiveSourcePath, reason: applied.detail });
      continue;
    }
    rewrittenSources.push(effectiveSourcePath);
    if (movedWithBundle) removeForSource(deps.backlinksDb, sourcePath);
    upsertForSource(deps.backlinksDb, effectiveSourcePath, extractDocRefs(applied.doc));
  }

  // 3. Re-index the moved doc itself under its new path.
  removeForSource(deps.backlinksDb, `${canonicalFrom}/doc.json`);
  try {
    const movedRaw = await fs.readFile(join(toAbs, "doc.json"), "utf8");
    const movedDoc = JSON.parse(movedRaw) as DocDocument;
    upsertForSource(deps.backlinksDb, `${canonicalTo}/doc.json`, extractDocRefs(movedDoc));
  } catch {
    // Defensive only — the file was just moved successfully above.
  }

  return {
    ok: true,
    moved: { fromPath: canonicalFrom, toPath: canonicalTo },
    rewrittenSources,
    failures,
  };
}
