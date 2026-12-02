/**
 * The staging contract. The `ops` on a sweep's changes are a preview in sweep order. A stage step
 * rebuilds ops from each approved change's `produced` blocks instead, against the page as it is
 * then, so rejecting one change never shifts another.
 */
import { createHash } from "node:crypto";
import { applyOps, serializeDocDocument, type DocDocument, type DocOp } from "@codecaine-ai/docs-model";
import { rewriteToOps } from "../rewrite";
import type { RewrittenBlock } from "../rewrite/protect";
import { Data, Effect } from "effect";
import type { BlockChange, PageResult } from "../types";

/**
 * The content hash docs-server stores as a proposal's baseHash: SHA-256 hex of the canonical
 * serialization (serializeDocDocument) of the validated page, as docs-server/src/bundle.ts computes
 * docHash. It is computed here so that docs-style does not depend on docs-server.
 */
export function docHash(doc: DocDocument): string {
  return createHash("sha256").update(serializeDocDocument(doc)).digest("hex");
}

/**
 * The review key of a change: "page#blockId" for a rewrite and "page#blockId@autofix" for an
 * autofix, so the two changes one block can get are reviewed apart.
 */
export function changeKey(pagePath: string, change: Pick<BlockChange, "blockId" | "kind">): string {
  return `${pagePath}#${change.blockId}${change.kind === "autofix" ? "@autofix" : ""}`;
}

/** Builds rewrite ops with the same bullet IDs for previews and staging. */
export function rewriteOps(doc: DocDocument, blockId: string, blocks: RewrittenBlock[]): DocOp[] {
  return rewriteToOps(structuredClone(doc), blockId, blocks, (n) => `${blockId}-r${n}`);
}

/**
 * The ops one change stages against `doc`. An autofix replaces its block's text, and a rewrite
 * rebuilds its lead and bullets from `produced`. Empty when the change has nothing to stage.
 */
export function changeOps(doc: DocDocument, change: BlockChange): DocOp[] {
  const produced = change.produced ?? [];
  if (change.kind === "autofix") return produced[0] ? [{ type: "updateBlock", blockId: change.blockId, text: produced[0].spans }] : [];
  return rewriteOps(doc, change.blockId, produced);
}

/** An approved change no longer applies to the page as it is now. */
export class StageConflict extends Data.TaggedError("StageConflict")<{ readonly message: string }> {}

// Port note (S-STRUCT): StagePlan stays a TypeScript type: it uses the imported type DocOp.
export interface StagePlan {
  ops: DocOp[];
  /** The keys of the changes the ops stage, in order. */
  staged: string[];
  /** Approved changes that are not staged, with the reason. */
  held: { key: string; reason: string }[];
}

/**
 * Plans the ops that stage the approved changes of one page, rebuilt one change at a time against
 * `doc`, the page as it is now. Pure.
 * - Compare `page.baseHash` with docHash(doc) first: a change that no longer applies fails with StageConflict.
 * - A rewrite's text includes its block's autofix, so a rewrite stages only when that autofix is
 *   approved too. Otherwise a rejected autofix would land inside the rewrite.
 */
export const planStageEffect = (doc: DocDocument, page: PageResult, approved: ReadonlySet<string>): Effect.Effect<StagePlan, StageConflict> =>
  Effect.suspend(() => {
  const autofixed = new Map(
    page.changes.filter((change) => change.kind === "autofix" && change.status === "accepted").map((change) => [change.blockId, change]),
  );
  let working = doc;
  const plan: StagePlan = { ops: [], staged: [], held: [] };
  for (const change of page.changes) {
    const key = changeKey(page.path, change);
    if (change.status !== "accepted" || !approved.has(key)) continue;
    if (!change.produced) {
      plan.held.push({ key, reason: "the change has no produced text to stage" });
      continue;
    }
    const autofix = change.kind === "rewrite" ? autofixed.get(change.blockId) : undefined;
    if (autofix && !approved.has(changeKey(page.path, autofix))) {
      plan.held.push({ key, reason: "its block's autofix is not approved, and the rewrite text includes it" });
      continue;
    }
    const ops = changeOps(working, change);
    const applied = ops.length ? applyOps(working, ops) : undefined;
    if (!applied?.ok) {
      return Effect.fail(new StageConflict({ message: `The ${change.kind} of block "${change.blockId}" no longer applies to ${page.path}.` }));
    }
    working = applied.doc;
    plan.ops.push(...ops);
    plan.staged.push(key);
  }
  return Effect.succeed(plan);
  });

/** planStageEffect, run now. Throws StageConflict. */
export function planStage(doc: DocDocument, page: PageResult, approved: ReadonlySet<string>): StagePlan {
  return Effect.runSync(planStageEffect(doc, page, approved));
}

/** The ops of planStage alone. */
export function stageOps(doc: DocDocument, page: PageResult, approved: ReadonlySet<string>): DocOp[] {
  return planStage(doc, page, approved).ops;
}
