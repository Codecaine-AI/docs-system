import { lintDocument, type LintReport } from "@codecaine-ai/docs-model/lint";
import { textMeasureReady } from "./text-measure";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { applyOps, type DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { docsFs, isDocsPathRefusal } from "@codecaine-ai/docs-index/safe-path";

import { loadDocBundle, normalizeBundlePath } from "./bundle";
import { createContentHash } from "./content-hash";
import {
  applyDocOpsToBundle,
  attachAgentRunToAnnotation,
} from "./doc-ops";
import { draftLockStore, type DraftLockInfo } from "./draft-locks";
import { withPathLock } from "./path-mutex";
import { withPatchBatch } from "./patch-ledger";
import { restoreFileWrite, rollbackSidecarWrite, type SidecarWrite } from "./sidecar-rollback";
import { Data, Effect, Schema } from "effect"

import { movedBlockProps } from "./changesets/move-proposal";
import { Unanswered, attempt, parseJson, runFacade } from "./changesets/promise-boundary";

export const PROPOSALS_SIDECAR_FILENAME = "proposals.json";

// Port note (S-STRUCT): DocProposal stays a TypeScript type: it uses the imported type DocOp.
export type DocProposal = {
  id: string;
  ops: DocOp[];
  changedBlockIds: string[];
  summary: string;
  baseHash: string;
  annotationId?: string;
  alias?: string;
  sessionId?: string;
  status: "staged" | "accepted" | "rejected";
  createdAt: string;
  resolvedAt?: string;
  lint?: LintReport;
};

// Port note (S-STRUCT): ProposalsDocument stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
export type ProposalsDocument = { schemaVersion: 1; proposals: DocProposal[] };
// Port note (S-STRUCT): ListedDocProposal stays a TypeScript type: it intersects `DocProposal`, which is not a struct of this file.
export type ListedDocProposal = DocProposal & { stale: boolean };

// Port note (S-STRUCT): ProposalFailure stays a TypeScript type: it uses the imported type LintReport.
type ProposalFailure = {
  ok: false;
  status: number;
  detail: string;
  current_hash?: string | undefined;
  expected_hash?: string | undefined;
  issues?: unknown;
  lint?: LintReport | undefined;
  held_by?: DraftLockInfo | undefined;
};

// Port note (S-ALIAS): SidecarRead stays a TypeScript type: it uses ProposalsDocument, which stays a TypeScript type.
type SidecarRead =
  | { ok: true; proposals: ProposalsDocument; hash: string; raw: Buffer }
  | { ok: true; proposals: ProposalsDocument; hash: null; raw: null }
  | { ok: false; status: number; detail: string };

const EMPTY_PROPOSALS: ProposalsDocument = { schemaVersion: 1, proposals: [] };

/** The rollback of a staged proposal cannot run: the sidecar is unreadable, or the proposal was resolved since. */
export class ProposalRollbackRefused extends Data.TaggedError("ProposalRollbackRefused")<{ readonly message: string }> {}

/** An accept failed and its rollback did not restore every write. `message` names both; `cause` is the first failure. */
export class ProposalRollbackIncomplete extends Data.TaggedError("ProposalRollbackIncomplete")<{
  readonly message: string;
  readonly cause: unknown;
}> {}


function proposalSidecarAbs(jsonAbs: string): string {
  return join(dirname(jsonAbs), PROPOSALS_SIDECAR_FILENAME);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isDocOp(value: unknown): value is DocOp {
  if (!isRecord(value) || typeof value.type !== "string") return false;
  switch (value.type) {
    case "insertBlock":
      return typeof value.blockId === "string" && typeof value.parentId === "string" &&
        Number.isInteger(value.index) && typeof value.blockType === "string" && isRecord(value.props);
    case "updateBlock":
    case "deleteBlock":
    case "splitBlock":
    case "componentAction":
      return typeof value.blockId === "string";
    case "moveBlock":
      return typeof value.blockId === "string" && typeof value.toParentId === "string" &&
        Number.isInteger(value.toIndex);
    case "mergeBlocks":
      return Array.isArray(value.blockIds) && value.blockIds.every((id) => typeof id === "string");
    default:
      return false;
  }
}

function validateProposal(value: unknown): value is DocProposal {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || !Array.isArray(value.ops) || !value.ops.every(isDocOp)) return false;
  if (!Array.isArray(value.changedBlockIds) || !value.changedBlockIds.every((id) => typeof id === "string")) return false;
  if (typeof value.summary !== "string" || typeof value.baseHash !== "string") return false;
  if (!(["staged", "accepted", "rejected"] as unknown[]).includes(value.status)) return false;
  if (typeof value.createdAt !== "string") return false;
  for (const key of ["annotationId", "alias", "sessionId", "resolvedAt"] as const) {
    if (value[key] !== undefined && typeof value[key] !== "string") return false;
  }
  return true;
}

const readProposalsSidecar = Effect.fn("readProposalsSidecar")(function* (
  docsRoot: string,
  abs: string,
  requireReadable = false,
): Effect.fn.Return<SidecarRead, Unanswered> {
  const read = yield* attempt(() => docsFs(docsRoot).readFile(abs)).pipe(
    Effect.map((raw) => ({ raw })),
    Effect.catchTag("Unanswered", (error): Effect.Effect<{ answer: SidecarRead }, Unanswered> => {
      const cause = error.cause;
      // A refused path is never read; it is not an empty sidecar either.
      if (isDocsPathRefusal(cause)) return Effect.succeed({ answer: { ok: false, status: cause.status, detail: cause.message } });
      if (requireReadable && !(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) return Effect.fail(error);
      return Effect.succeed({ answer: { ok: true, proposals: EMPTY_PROPOSALS, hash: null, raw: null } });
    }),
  );
  if ("answer" in read) return read.answer;
  const raw = read.raw;
  const content = raw.toString("utf8");
  const parsed = parseJson(content);
  if (!parsed) return { ok: false, status: 422, detail: "Proposals sidecar is not valid JSON" };
  const value = parsed.value;
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.proposals) ||
      !value.proposals.every(validateProposal)) {
    return { ok: false, status: 422, detail: "Proposals sidecar failed schema validation" };
  }
  return { ok: true, proposals: value as ProposalsDocument, hash: createContentHash(content), raw };
});

const writeProposalsSidecar = Effect.fn("writeProposalsSidecar")(function* (docsRoot: string, abs: string, document: ProposalsDocument) {
  const content = `${JSON.stringify(document, null, 2)}\n`;
  yield* attempt(() => docsFs(docsRoot).atomicWrite(abs, content));
  return { content, hash: createContentHash(content) };
});

function changedBlockIds(ops: DocOp[]): string[] {
  const ids = new Set<string>();
  for (const op of ops) {
    if (op.type === "insertBlock") {
      ids.add(op.blockId);
      ids.add(op.parentId);
    } else if (op.type === "moveBlock") {
      ids.add(op.blockId);
      ids.add(op.toParentId);
    } else if (op.type === "mergeBlocks") {
      op.blockIds.forEach((id) => ids.add(id));
    } else {
      ids.add(op.blockId);
    }
  }
  // splitBlock and mergeBlocks mint result ids during apply, so those new ids
  // are unknowable while staging; only their statically named inputs appear.
  return [...ids];
}

// Port note (S-ALIAS): GetBundleProposalsResult stays a TypeScript type: it uses ListedDocProposal, which stays a TypeScript type.
export type GetBundleProposalsResult =
  | { ok: true; proposals: ListedDocProposal[]; hash: string | null; docHash: string }
  | ProposalFailure;

const getBundleProposalsEffect = Effect.fn("getBundleProposals")(function* (
  docsRoot: string,
  path: string,
): Effect.fn.Return<GetBundleProposalsResult, Unanswered> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  const loaded = yield* attempt(() => loadDocBundle(docsRoot, path));
  if ("error" in loaded) return { ok: false, ...loaded.error };
  const existing = yield* readProposalsSidecar(docsRoot, proposalSidecarAbs(jsonAbs));
  if (!existing.ok) return existing;
  return {
    ok: true,
    proposals: existing.proposals.proposals.map((proposal) => ({
      ...proposal,
      stale: proposal.status === "staged" && proposal.baseHash !== loaded.docHash,
    })),
    hash: existing.hash,
    docHash: loaded.docHash,
  };
});

export async function getBundleProposals(
  docsRoot: string,
  path: string,
): Promise<GetBundleProposalsResult> {
  return runFacade(getBundleProposalsEffect(docsRoot, path));
}

// Port note (S-STRUCT): StageBundleProposalInput stays a TypeScript type: it uses the imported type DocOp.
export type StageBundleProposalInput = {
  ops: DocOp[];
  summary: string;
  expectedHash?: string | undefined;
  annotationId?: string | undefined;
  alias?: string | undefined;
  sessionId?: string | undefined;
};

// Port note (S-ALIAS): StageBundleProposalResult stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
export type StageBundleProposalResult =
  | { ok: true; proposal: DocProposal; proposals: ProposalsDocument; hash: string; lint: LintReport }
  | ProposalFailure;

type TrackStagedProposal = (rollback: () => Promise<void>) => void;

/** The locked rollback of one staged proposal: put back the sidecar bytes, or drop only that proposal. */
const rollbackStagedProposal = Effect.fn("rollbackStagedProposal")(function* (
  docsRoot: string,
  path: string,
  before: Buffer | null,
  writtenContent: string,
  proposalId: string,
) {
  const current = yield* readProposalsSidecar(docsRoot, path, true);
  if (!current.ok) return yield* new ProposalRollbackRefused({ message: current.detail });
  if (current.raw?.equals(Buffer.from(writtenContent))) {
    const fs = docsFs(docsRoot);
    if (before === null) yield* attempt(() => fs.unlink(path));
    else yield* attempt(() => fs.atomicWrite(path, before));
    return;
  }

  // An unrelated proposal can be staged or resolved between this write and rollback.
  const owned = current.proposals.proposals.find((item) => item.id === proposalId);
  if (!owned) return;
  if (owned.status !== "staged") return yield* new ProposalRollbackRefused({ message: `Proposal ${proposalId} was already ${owned.status}.` });
  yield* writeProposalsSidecar(docsRoot, path, {
    ...current.proposals,
    proposals: current.proposals.proposals.filter((item) => item.id !== proposalId),
  });
});

/** The rollback a staging hands to its caller: a Promise, run under the sidecar lock. */
function stagedProposalRollback(
  docsRoot: string,
  path: string,
  before: Buffer | null,
  writtenContent: string,
  proposalId: string,
): () => Promise<void> {
  return () => withPathLock(path, () => runFacade(rollbackStagedProposal(docsRoot, path, before, writtenContent, proposalId)));
}

const appendStagedProposal = Effect.fn("appendStagedProposal")(function* (
  docsRoot: string,
  path: string,
  existing: Extract<SidecarRead, { ok: true }>,
  proposal: DocProposal,
  lint: LintReport,
  trackRollback: TrackStagedProposal | undefined,
): Effect.fn.Return<StageBundleProposalResult, Unanswered> {
  const proposals = { schemaVersion: 1 as const, proposals: [...existing.proposals.proposals, proposal] };
  const written = yield* writeProposalsSidecar(docsRoot, path, proposals);
  trackRollback?.(stagedProposalRollback(docsRoot, path, existing.raw, written.content, proposal.id));
  return { ok: true, proposal, proposals, hash: written.hash, lint };
});

function dryRunProposal(document: DocDocument, input: StageBundleProposalInput) {
  const options = Object.hasOwn(input, movedBlockProps) ? { storedProps: true } : undefined;
  return applyOps(document, input.ops, () => randomUUID(), options);
}

const stageBundleProposalLocked = Effect.fn("stageBundleProposal")(function* (
  docsRoot: string,
  path: string,
  sidecarAbs: string,
  input: StageBundleProposalInput,
  sessionId: string | undefined,
  trackRollback: TrackStagedProposal | undefined,
): Effect.fn.Return<StageBundleProposalResult, Unanswered> {
  const loaded = yield* attempt(() => loadDocBundle(docsRoot, path));
  if ("error" in loaded) return { ok: false, ...loaded.error };
  if (input.expectedHash && input.expectedHash !== loaded.docHash) {
    return { ok: false, status: 409, detail: "Doc bundle is stale; reload before staging proposal.", current_hash: loaded.docHash, expected_hash: input.expectedHash };
  }
  const lock = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: loaded.bundlePath }, sessionId ?? input.sessionId);
  if (lock.blocked) return { ok: false, status: 423, detail: "Draft in progress — another session is editing this file.", held_by: lock.heldBy };
  const dryRun = dryRunProposal(loaded.document, input);
  if (!dryRun.ok) return { ok: false, status: 400, detail: "Doc ops failed to apply", issues: dryRun.issues };
  yield* attempt(() => textMeasureReady());
  const lint = lintDocument(dryRun.doc, { phase: "draft", baseline: loaded.document });
  const existing = yield* readProposalsSidecar(docsRoot, sidecarAbs);
  if (!existing.ok) return existing;
  const proposal: DocProposal = {
    lint,
    id: randomUUID(), ops: input.ops, changedBlockIds: changedBlockIds(input.ops),
    summary: input.summary, baseHash: loaded.docHash,
    ...(input.annotationId !== undefined ? { annotationId: input.annotationId } : {}),
    ...(input.alias !== undefined ? { alias: input.alias } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    status: "staged", createdAt: new Date().toISOString(),
  };
  return yield* appendStagedProposal(docsRoot, sidecarAbs, existing, proposal, lint, trackRollback);
});

export async function stageBundleProposal(
  docsRoot: string,
  path: string,
  input: StageBundleProposalInput,
  sessionId?: string,
  trackRollback?: TrackStagedProposal,
): Promise<StageBundleProposalResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  if (!Array.isArray(input.ops) || !input.ops.every(isDocOp)) {
    return { ok: false, status: 400, detail: "Doc ops failed to apply", issues: [{ path: "$.ops", message: "Proposal ops are invalid." }] };
  }
  if (typeof input.summary !== "string") {
    return { ok: false, status: 400, detail: "Proposal summary is invalid" };
  }
  const sidecarAbs = proposalSidecarAbs(jsonAbs);
  // The lock is the Promise path mutex: the facade runs the locked Effect once inside it.
  return withPathLock(sidecarAbs, () =>
    runFacade(stageBundleProposalLocked(docsRoot, path, sidecarAbs, input, sessionId, trackRollback)));
}

const stageAgainstDocumentLocked = Effect.fn("stageBundleProposalAgainstDocument")(function* (
  docsRoot: string,
  path: string,
  sidecarAbs: string,
  input: StageBundleProposalInput,
  baseHash: string,
  lint: LintReport,
  sessionId: string | undefined,
  trackRollback: TrackStagedProposal | undefined,
): Effect.fn.Return<StageBundleProposalResult, Unanswered> {
  const lock = draftLockStore.forRoot(docsRoot).checkForMutation(
    { kind: "doc", path: normalizeBundlePath(path) },
    sessionId ?? input.sessionId,
  );
  if (lock.blocked) return { ok: false, status: 423, detail: "Draft in progress — another session is editing this file.", held_by: lock.heldBy };
  const existing = yield* readProposalsSidecar(docsRoot, sidecarAbs);
  if (!existing.ok) return existing;
  const proposal: DocProposal = {
    lint,
    id: randomUUID(),
    ops: input.ops,
    changedBlockIds: changedBlockIds(input.ops),
    summary: input.summary,
    baseHash,
    ...(input.annotationId !== undefined ? { annotationId: input.annotationId } : {}),
    ...(input.alias !== undefined ? { alias: input.alias } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    status: "staged",
    createdAt: new Date().toISOString(),
  };
  return yield* appendStagedProposal(docsRoot, sidecarAbs, existing, proposal, lint, trackRollback);
});

/**
 * Stages against a supplied virtual base document. Split-doc uses this for
 * the destination proposal before its create-doc tree op materializes the
 * canonical doc.json. The proposal remains ordinary: after create-doc runs,
 * its baseHash matches that minimal document and normal accept logic applies.
 */
export async function stageBundleProposalAgainstDocument(
  docsRoot: string,
  path: string,
  input: StageBundleProposalInput,
  baseDocument: DocDocument,
  sessionId?: string,
  trackRollback?: TrackStagedProposal,
): Promise<StageBundleProposalResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  if (!Array.isArray(input.ops) || !input.ops.every(isDocOp)) {
    return { ok: false, status: 400, detail: "Doc ops failed to apply", issues: [{ path: "$.ops", message: "Proposal ops are invalid." }] };
  }
  const baseHash = createContentHash(serializeDocDocument(baseDocument));
  if (input.expectedHash && input.expectedHash !== baseHash) {
    return { ok: false, status: 409, detail: "Virtual document is stale.", current_hash: baseHash, expected_hash: input.expectedHash };
  }
  const dryRun = dryRunProposal(baseDocument, input);
  if (!dryRun.ok) return { ok: false, status: 400, detail: "Doc ops failed to apply", issues: dryRun.issues };

  await textMeasureReady();
  const lint = lintDocument(dryRun.doc, { phase: "draft", baseline: baseDocument });
  const sidecarAbs = proposalSidecarAbs(jsonAbs);
  // The lock is the Promise path mutex: the facade runs the locked Effect once inside it.
  return withPathLock(sidecarAbs, () =>
    runFacade(stageAgainstDocumentLocked(docsRoot, path, sidecarAbs, input, baseHash, lint, sessionId, trackRollback)));
}

export const AcceptBundleProposalInput = Schema.Struct({
  expectedHash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  sessionId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type AcceptBundleProposalInput = typeof AcceptBundleProposalInput.Type
// Port note (S-ALIAS): AcceptBundleProposalResult stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
export type AcceptBundleProposalResult =
  | { ok: true; proposal: DocProposal; proposals: ProposalsDocument; proposalsHash: string; doc: DocDocument; hash: string; patchId: string; lint: LintReport; normalization?: { ops: DocOp[]; message: string } | undefined }
  | ProposalFailure;

// Port note (S-STRUCT): AcceptBundleProposalOptions stays a TypeScript type: it holds callbacks.
type AcceptBundleProposalOptions = {
  lintPhase?: "draft" | "complete";
  onApplied?: (entry: { patchId: string; proposal: DocProposal }) => void;
  onSidecarWritten?: (kind: "proposal" | "annotation", write: SidecarWrite) => void;
};

/** The locked part of acceptBundleProposal: apply the ops, then write the sidecars, rolling back here when asked. */
const acceptBundleProposalLocked = Effect.fn("acceptBundleProposal")(function* (
  docsRoot: string,
  path: string,
  sidecarAbs: string,
  proposalId: string,
  input: AcceptBundleProposalInput,
  options: AcceptBundleProposalOptions | undefined,
  rollbackHere: boolean,
): Effect.fn.Return<AcceptBundleProposalResult, Unanswered | ProposalRollbackIncomplete> {
  const existing = yield* readProposalsSidecar(docsRoot, sidecarAbs);
  if (!existing.ok) return existing;
  if (input.expectedHash && input.expectedHash !== existing.hash) return { ok: false, status: 409, detail: "Proposals sidecar is stale; reload before accepting.", current_hash: existing.hash ?? undefined, expected_hash: input.expectedHash };
  const index = existing.proposals.proposals.findIndex((item) => item.id === proposalId);
  const proposal = existing.proposals.proposals[index];
  const before = existing.raw;
  if (index < 0 || proposal === undefined || before === null) return { ok: false, status: 404, detail: `Proposal not found: ${proposalId}` };
  if (proposal.status !== "staged") return { ok: false, status: 409, detail: `Proposal is already ${proposal.status}.` };
  const loaded = yield* attempt(() => loadDocBundle(docsRoot, path));
  if ("error" in loaded) return { ok: false, ...loaded.error };
  if (loaded.docHash !== proposal.baseHash) return { ok: false, status: 409, detail: "stale-proposal", current_hash: loaded.docHash, expected_hash: proposal.baseHash };
  let rollbackDoc: (() => Promise<string | undefined>) | undefined;
  const applied = yield* attempt(() => applyDocOpsToBundle(docsRoot, path, proposal.ops, proposal.baseHash, input.sessionId ?? proposal.sessionId, {
    // These ops came from disk and may predate the current authoring rules.
    storedProps: true,
    lintPhase: options?.lintPhase ?? "complete",
    ...(rollbackHere ? { onWritten: (rollback: () => Promise<string | undefined>) => { rollbackDoc = rollback; } } : {}),
  }));
  if (!applied.ok) {
    if (applied.status === 409) return { ...applied, detail: "stale-proposal" };
    return applied;
  }
  const accepted: DocProposal = { ...proposal, status: "accepted", resolvedAt: new Date().toISOString() };
  const proposals: ProposalsDocument = { schemaVersion: 1, proposals: existing.proposals.proposals.map((item, itemIndex) => itemIndex === index ? accepted : item) };
  let proposalWrite: SidecarWrite | undefined;
  let annotationWrite: SidecarWrite | undefined;
  const rollback = (detail: string) => attempt(async () => {
    const annotationError = annotationWrite && await rollbackSidecarWrite(docsRoot, annotationWrite);
    const proposalError = proposalWrite && await restoreFileWrite(docsRoot, proposalWrite, "Sidecar");
    const docError = await rollbackDoc?.();
    const errors = [annotationError, proposalError, docError].filter(Boolean);
    return errors.length ? `${detail} Rollback incomplete: ${errors.join("; ")}` : detail;
  });
  const result = yield* Effect.gen(function* (): Effect.fn.Return<AcceptBundleProposalResult, Unanswered> {
    yield* Effect.try({
      try: () => options?.onApplied?.({ patchId: applied.patchId, proposal: accepted }),
      catch: (cause) => new Unanswered({ cause }),
    });
    const written = yield* writeProposalsSidecar(docsRoot, sidecarAbs, proposals);
    const write = { path: sidecarAbs, before, after: written.content };
    if (rollbackHere) proposalWrite = write;
    yield* Effect.try({
      try: () => options?.onSidecarWritten?.("proposal", write),
      catch: (cause) => new Unanswered({ cause }),
    });
    const annotationId = accepted.annotationId;
    const attached = annotationId
      ? yield* attempt(() => attachAgentRunToAnnotation(docsRoot, path, {
        annotationId,
        sessionId: input.sessionId ?? accepted.sessionId ?? "anonymous",
        patchId: applied.patchId,
        summary: accepted.summary,
        changedIds: accepted.changedBlockIds,
      }, (write) => {
        if (rollbackHere) annotationWrite = write;
        options?.onSidecarWritten?.("annotation", write);
      }))
      : undefined;
    if (attached && !attached.ok) return attached;
    return {
      ok: true,
      proposal: accepted,
      proposals,
      proposalsHash: written.hash,
      doc: applied.doc,
      hash: applied.hash,
      patchId: applied.patchId,
      lint: applied.lint,
      normalization: applied.normalization,
    };
  }).pipe(
    Effect.catchTag("Unanswered", (error): Effect.Effect<never, Unanswered | ProposalRollbackIncomplete> => {
      if (!rollbackHere) return Effect.fail(error);
      const detail = error.cause instanceof Error ? error.cause.message : String(error.cause);
      return rollback(detail).pipe(
        Effect.flatMap((restored): Effect.Effect<never, Unanswered | ProposalRollbackIncomplete> =>
          restored !== detail ? Effect.fail(new ProposalRollbackIncomplete({ message: restored, cause: error.cause })) : Effect.fail(error)),
      );
    }),
  );
  if (!result.ok && rollbackHere) return { ...result, detail: yield* rollback(result.detail) };
  return result;
});

export async function acceptBundleProposal(
  docsRoot: string,
  path: string,
  proposalId: string,
  input: AcceptBundleProposalInput = {},
  options?: AcceptBundleProposalOptions,
): Promise<AcceptBundleProposalResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  const sidecarAbs = proposalSidecarAbs(jsonAbs);
  // The change-set coordinator supplies both hooks and rolls back the whole batch.
  const rollbackHere = !options?.onApplied || !options.onSidecarWritten;
  // The lock is the Promise path mutex: the facade runs the locked Effect once inside it.
  const accept = () => withPathLock(sidecarAbs, () =>
    runFacade(acceptBundleProposalLocked(docsRoot, path, sidecarAbs, proposalId, input, options, rollbackHere)));

  if (!rollbackHere) return accept();
  // A refused accept must not evict an earlier undo entry before its patch is removed.
  // Trim in ledger order so a later change-set keeps its compound undo.
  return withPatchBatch(docsRoot, accept);
}

export const RejectBundleProposalInput = Schema.Struct({
  expectedHash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  sessionId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type RejectBundleProposalInput = typeof RejectBundleProposalInput.Type
// Port note (S-ALIAS): RejectBundleProposalResult stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
export type RejectBundleProposalResult =
  | { ok: true; proposal: DocProposal; proposals: ProposalsDocument; hash: string }
  | ProposalFailure;

export function hasActiveSiblingProposal(proposals: ProposalsDocument, proposal: DocProposal): boolean {
  const annotationId = proposal.annotationId;
  return annotationId !== undefined && proposals.proposals.some(
    (sibling) =>
      sibling.id !== proposal.id &&
      sibling.annotationId === annotationId &&
      (sibling.status === "staged" || sibling.status === "accepted"),
  );
}

const rejectBundleProposalLocked = Effect.fn("rejectBundleProposal")(function* (
  docsRoot: string,
  path: string,
  sidecarAbs: string,
  proposalId: string,
  input: RejectBundleProposalInput,
): Effect.fn.Return<RejectBundleProposalResult, Unanswered> {
  const existing = yield* readProposalsSidecar(docsRoot, sidecarAbs);
  if (!existing.ok) return existing;
  if (input.expectedHash && input.expectedHash !== existing.hash) return { ok: false, status: 409, detail: "Proposals sidecar is stale; reload before rejecting.", current_hash: existing.hash ?? undefined, expected_hash: input.expectedHash };
  const index = existing.proposals.proposals.findIndex((item) => item.id === proposalId);
  const proposal = existing.proposals.proposals[index];
  if (index < 0 || proposal === undefined) return { ok: false, status: 404, detail: `Proposal not found: ${proposalId}` };
  if (proposal.status !== "staged") return { ok: false, status: 409, detail: `Proposal is already ${proposal.status}.` };
  const lock = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: normalizeBundlePath(path) }, input.sessionId ?? proposal.sessionId);
  if (lock.blocked) return { ok: false, status: 423, detail: "Draft in progress — another session is editing this file.", held_by: lock.heldBy };
  const rejected: DocProposal = { ...proposal, status: "rejected", resolvedAt: new Date().toISOString() };
  const proposals: ProposalsDocument = { schemaVersion: 1, proposals: existing.proposals.proposals.map((item, itemIndex) => itemIndex === index ? rejected : item) };
  const written = yield* writeProposalsSidecar(docsRoot, sidecarAbs, proposals);
  return { ok: true, proposal: rejected, proposals, hash: written.hash };
});

export async function rejectBundleProposal(
  docsRoot: string,
  path: string,
  proposalId: string,
  input: RejectBundleProposalInput = {},
): Promise<RejectBundleProposalResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  const sidecarAbs = proposalSidecarAbs(jsonAbs);
  // The lock is the Promise path mutex: the facade runs the locked Effect once inside it.
  return withPathLock(sidecarAbs, () => runFacade(rejectBundleProposalLocked(docsRoot, path, sidecarAbs, proposalId, input)));
}
