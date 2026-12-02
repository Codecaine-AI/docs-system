import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { moveDocBundle, type MoveDocResult } from "@codecaine-ai/docs-index/move-doc";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";

import { getBacklinksDb } from "./backlinks-cache";
import { loadDocWithHash } from "./bundle";
import { applyDocOpsToBundle } from "./doc-ops";
import { isDocHistoryWriteError, recordMovedPages } from "./doc-history";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { lstat } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { guardWholeFolderOperation } from "@codecaine-ai/docs-index/subtree-guard";

// TODO(port:A-FN): moveDocWithRewrites: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Binds the docs-index move to the server's rewrite and backlink operations. */
export async function moveDocWithRewrites(
  docsRoot: string,
  from: string,
  to: string,
): Promise<MoveDocResult> {
  const backlinksDb = await getBacklinksDb(docsRoot);
  // The moved pages' versions at their new paths go to the history before the rename.
  // Only for a move that can land: a taken destination refuses in moveDocBundle and records nothing.
  const fromJson = resolveDocBundleJsonPath(docsRoot, from);
  const toJson = resolveDocBundleJsonPath(docsRoot, to);
  if (fromJson && toJson) {
    const bundle = (json: string) => (json.toLowerCase().endsWith("/doc.json") ? dirname(json) : json);
    const free = await lstat(bundle(toJson)).then(() => false, () => true);
    // The move's whole-folder checks first: a move moveDocBundle would refuse (an excluded or record file in the
    // folder) records nothing, so no refused page's bytes reach the history.
    const rel = (abs: string) => relative(resolve(docsRoot), abs).split(sep).join("/");
    const guarded = free && (await guardWholeFolderOperation(docsRoot, rel(bundle(fromJson)), { operation: "move", destination: rel(bundle(toJson)) })).ok;
    if (guarded) {
      try {
        await recordMovedPages(docsRoot, bundle(fromJson), bundle(toJson));
      } catch (error) {
        // A failed history write fails the move with a typed 500, before anything moves.
        if (isDocHistoryWriteError(error)) return { ok: false, status: error.status, detail: error.message };
        throw error;
      }
    }
  }
  // TODO(port:A-CALLBACK): loadCanvas: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  // TODO(port:A-CALLBACK): saveCanvas: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  return moveDocBundle(docsRoot, from, to, {
    applyDocOps: (docsRootArg, path, ops, expectedHash) =>
      applyDocOpsToBundle(docsRootArg, path, ops, expectedHash, undefined),
    loadDoc: loadDocWithHash,
    // Rewrites go through the docs-root chokepoint: a source that is excluded,
    // or that a symbolic link carries into an excluded folder or out of the
    // root, is refused at the read and at the write.
    loadCanvas: async (docsRootArg, canvasRelPath) => {
      try {
        const raw = await docsFs(docsRootArg).readFile(canvasRelPath, "utf8");
        return { ok: true, canvas: JSON.parse(raw) as InteractiveCanvasDocument };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
    saveCanvas: async (docsRootArg, canvasRelPath, canvas) => {
      try {
        await docsFs(docsRootArg).atomicWrite(canvasRelPath, `${JSON.stringify(canvas, null, 2)}\n`);
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
    backlinksDb,
    projectId: "",
  });
}
