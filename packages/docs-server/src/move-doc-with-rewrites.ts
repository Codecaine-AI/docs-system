import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { moveDocBundle, type MoveDocResult } from "@codecaine-ai/docs-index/move-doc";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";

import { getBacklinksDb } from "./backlinks-cache";
import { loadDocWithHash } from "./bundle";
import { applyDocOpsToBundle } from "./doc-ops";

/** Binds the docs-index move to the server's rewrite and backlink operations. */
export async function moveDocWithRewrites(
  docsRoot: string,
  from: string,
  to: string,
): Promise<MoveDocResult> {
  const backlinksDb = await getBacklinksDb(docsRoot);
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
