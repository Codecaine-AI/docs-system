import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { moveDocBundle, type MoveDocResult } from "@codecaine-ai/docs-index/move-doc";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";

import { getBacklinksDb } from "./backlinks-cache";
import { loadDocWithHash } from "./bundle";
import { applyDocOpsToBundle } from "./doc-ops";
import { recordMovedPagesEffect } from "./doc-history";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { lstat } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { guardWholeFolderOperation } from "@codecaine-ai/docs-index/subtree-guard";
import { Effect } from "effect";

import { Unanswered, attempt, runFacade } from "./changesets/promise-boundary";

/** Binds the docs-index move to the server's rewrite and backlink operations. */
const moveDocWithRewritesEffect = Effect.fn("moveDocWithRewrites")(function* (docsRoot: string, from: string, to: string) {
  const backlinksDb = yield* attempt(() => getBacklinksDb(docsRoot));
  // The moved pages' versions at their new paths go to the history before the rename.
  // Only for a move that can land: a taken destination refuses in moveDocBundle and records nothing.
  const fromJson = resolveDocBundleJsonPath(docsRoot, from);
  const toJson = resolveDocBundleJsonPath(docsRoot, to);
  if (fromJson && toJson) {
    const bundle = (json: string) => (json.toLowerCase().endsWith("/doc.json") ? dirname(json) : json);
    const free = yield* attempt(() => lstat(bundle(toJson))).pipe(
      Effect.map(() => false),
      Effect.orElseSucceed(() => true),
    );
    // The move's whole-folder checks first: a move moveDocBundle would refuse (an excluded or record file in the
    // folder) records nothing, so no refused page's bytes reach the history.
    const rel = (abs: string) => relative(resolve(docsRoot), abs).split(sep).join("/");
    const guarded = free && (yield* attempt(() => guardWholeFolderOperation(docsRoot, rel(bundle(fromJson)), { operation: "move", destination: rel(bundle(toJson)) }))).ok;
    if (guarded) {
      const refused = yield* recordMovedPagesEffect(docsRoot, bundle(fromJson), bundle(toJson)).pipe(
        Effect.map(() => null),
        // A failed history write fails the move with a typed 500, before anything moves.
        Effect.catchTag("DocHistoryWriteError", (error): Effect.Effect<MoveDocResult> =>
          Effect.succeed({ ok: false, status: error.status, detail: error.message })),
        Effect.catchTag("HistoryIoError", (error) => Effect.fail(new Unanswered({ cause: error.cause }))),
      );
      if (refused) return refused;
    }
  }
  return yield* attempt(() => moveDocBundle(docsRoot, from, to, {
    applyDocOps: (docsRootArg, path, ops, expectedHash) =>
      applyDocOpsToBundle(docsRootArg, path, ops, expectedHash, undefined),
    loadDoc: loadDocWithHash,
    // Rewrites go through the docs-root chokepoint: a source that is excluded,
    // or that a symbolic link carries into an excluded folder or out of the
    // root, is refused at the read and at the write.
    // Stays async: moveDocBundle (docs-index) takes Promise callbacks, and a refusal is its answer, not a failure.
    loadCanvas: async (docsRootArg, canvasRelPath) => {
      try {
        const raw = await docsFs(docsRootArg).readFile(canvasRelPath, "utf8");
        return { ok: true, canvas: JSON.parse(raw) as InteractiveCanvasDocument };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
    // Stays async: moveDocBundle (docs-index) takes Promise callbacks, and a refusal is its answer, not a failure.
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
  }));
});

/** Binds the docs-index move to the server's rewrite and backlink operations. */
export async function moveDocWithRewrites(
  docsRoot: string,
  from: string,
  to: string,
): Promise<MoveDocResult> {
  return runFacade(moveDocWithRewritesEffect(docsRoot, from, to));
}
