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
import { Schema } from "effect"

export const PROPOSALS_SIDECAR_FILENAME = "proposals.json";

// TODO(port:S-STRUCT) DocProposal stays a TypeScript type: it uses the imported type DocOp.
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

// TODO(port:S-STRUCT) ProposalsDocument stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
export type ProposalsDocument = { schemaVersion: 1; proposals: DocProposal[] };
// TODO(port:S-STRUCT) ListedDocProposal stays a TypeScript type: it intersects `DocProposal`, which is not a struct of this file.
export type ListedDocProposal = DocProposal & { stale: boolean };

// TODO(port:S-STRUCT) ProposalFailure stays a TypeScript type: it uses the imported type LintReport.
type ProposalFailure = {
  ok: false;
  status: number;
  detail: string;
  current_hash?: string;
  expected_hash?: string;
  issues?: unknown;
  lint?: LintReport;
  held_by?: DraftLockInfo;
};

// TODO(port:S-ALIAS) SidecarRead stays a TypeScript type: it uses ProposalsDocument, which stays a TypeScript type.
type SidecarRead =
  | { ok: true; proposals: ProposalsDocument; hash: string; raw: Buffer }
  | { ok: true; proposals: ProposalsDocument; hash: null; raw: null }
  | { ok: false; status: number; detail: string };

const EMPTY_PROPOSALS: ProposalsDocument = { schemaVersion: 1, proposals: [] };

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

// TODO(port:A-FN): readProposalsSidecar: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function readProposalsSidecar(
  docsRoot: string,
  abs: string,
  requireReadable = false,
): Promise<SidecarRead> {
  let raw: Buffer;
  try {
    raw = await docsFs(docsRoot).readFile(abs);
  } catch (error) {
    // A refused path is never read; it is not an empty sidecar either.
    if (isDocsPathRefusal(error)) return { ok: false, status: error.status, detail: error.message };
    if (requireReadable && !(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
    return { ok: true, proposals: EMPTY_PROPOSALS, hash: null, raw: null };
  }
  const content = raw.toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { ok: false, status: 422, detail: "Proposals sidecar is not valid JSON" };
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !Array.isArray(parsed.proposals) ||
      !parsed.proposals.every(validateProposal)) {
    return { ok: false, status: 422, detail: "Proposals sidecar failed schema validation" };
  }
  return { ok: true, proposals: parsed as ProposalsDocument, hash: createContentHash(content), raw };
}

// TODO(port:A-FN): writeProposalsSidecar: convertible: no await or throw in try, no runner in reach, no returned Promise
async function writeProposalsSidecar(docsRoot: string, abs: string, document: ProposalsDocument) {
  const content = `${JSON.stringify(document, null, 2)}\n`;
  await docsFs(docsRoot).atomicWrite(abs, content);
  return { content, hash: createContentHash(content) };
}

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

// TODO(port:S-ALIAS) GetBundleProposalsResult stays a TypeScript type: it uses ListedDocProposal, which stays a TypeScript type.
export type GetBundleProposalsResult =
  | { ok: true; proposals: ListedDocProposal[]; hash: string | null; docHash: string }
  | ProposalFailure;

// TODO(port:A-FN): getBundleProposals: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function getBundleProposals(
  docsRoot: string,
  path: string,
): Promise<GetBundleProposalsResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  const loaded = await loadDocBundle(docsRoot, path);
  if ("error" in loaded) return { ok: false, ...loaded.error };
  const existing = await readProposalsSidecar(docsRoot, proposalSidecarAbs(jsonAbs));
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
}

// TODO(port:S-STRUCT) StageBundleProposalInput stays a TypeScript type: it uses the imported type DocOp.
export type StageBundleProposalInput = {
  ops: DocOp[];
  summary: string;
  expectedHash?: string;
  annotationId?: string;
  alias?: string;
  sessionId?: string;
};

// TODO(port:S-ALIAS) StageBundleProposalResult stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
export type StageBundleProposalResult =
  | { ok: true; proposal: DocProposal; proposals: ProposalsDocument; hash: string; lint: LintReport }
  | ProposalFailure;

type TrackStagedProposal = (rollback: () => Promise<void>) => void;

// TODO(port:A-FN): appendStagedProposal: it uses `writeProposalsSidecar` where the rule cannot yield an Effect, and a runner must not run inside an Effect
async function appendStagedProposal(
  docsRoot: string,
  path: string,
  existing: Extract<SidecarRead, { ok: true }>,
  proposal: DocProposal,
  lint: LintReport,
  trackRollback?: TrackStagedProposal,
): Promise<StageBundleProposalResult> {
  const proposals = { schemaVersion: 1 as const, proposals: [...existing.proposals.proposals, proposal] };
  const written = await writeProposalsSidecar(docsRoot, path, proposals);
  // TODO(port:A-CALLBACK): withPathLock callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  trackRollback?.(() => withPathLock(path, async () => {
    const current = await readProposalsSidecar(docsRoot, path, true);
    if (!current.ok) throw new Error(current.detail);
    if (current.raw?.equals(Buffer.from(written.content))) {
      const fs = docsFs(docsRoot);
      if (existing.raw === null) await fs.unlink(path);
      else await fs.atomicWrite(path, existing.raw);
      return;
    }

    // An unrelated proposal can be staged or resolved between this write and rollback.
    const owned = current.proposals.proposals.find((item) => item.id === proposal.id);
    if (!owned) return;
    if (owned.status !== "staged") throw new Error(`Proposal ${proposal.id} was already ${owned.status}.`);
    await writeProposalsSidecar(docsRoot, path, {
      ...current.proposals,
      proposals: current.proposals.proposals.filter((item) => item.id !== proposal.id),
    });
  }));
  return { ok: true, proposal, proposals, hash: written.hash, lint };
}

// TODO(port:A-FN): stageBundleProposal: it returns `withPathLock(sidecarAbs, async () => { const ...`, which may be a Promise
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
  // TODO(port:A-CALLBACK): withPathLock callback: it returns `appendStagedProposal(docsRoot, sidecarAbs, ex...`, which may be a Promise
  return withPathLock(sidecarAbs, async () => {
    const loaded = await loadDocBundle(docsRoot, path);
    if ("error" in loaded) return { ok: false as const, ...loaded.error };
    if (input.expectedHash && input.expectedHash !== loaded.docHash) {
      return { ok: false as const, status: 409, detail: "Doc bundle is stale; reload before staging proposal.", current_hash: loaded.docHash, expected_hash: input.expectedHash };
    }
    const lock = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: loaded.bundlePath }, sessionId ?? input.sessionId);
    if (lock.blocked) return { ok: false as const, status: 423, detail: "Draft in progress — another session is editing this file.", held_by: lock.heldBy };
    const dryRun = applyOps(loaded.document, input.ops, () => randomUUID());
    if (!dryRun.ok) return { ok: false as const, status: 400, detail: "Doc ops failed to apply", issues: dryRun.issues };
    await textMeasureReady();
    const lint = lintDocument(dryRun.doc, { phase: "draft", baseline: loaded.document });
    const existing = await readProposalsSidecar(docsRoot, sidecarAbs);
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
    return appendStagedProposal(docsRoot, sidecarAbs, existing, proposal, lint, trackRollback);
  });
}

// TODO(port:A-FN): stageBundleProposalAgainstDocument: it returns `withPathLock(sidecarAbs, async () => { const ...`, which may be a Promise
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
  const dryRun = applyOps(baseDocument, input.ops, () => randomUUID());
  if (!dryRun.ok) return { ok: false, status: 400, detail: "Doc ops failed to apply", issues: dryRun.issues };

  await textMeasureReady();
  const lint = lintDocument(dryRun.doc, { phase: "draft", baseline: baseDocument });
  const sidecarAbs = proposalSidecarAbs(jsonAbs);
  // TODO(port:A-CALLBACK): withPathLock callback: it returns `appendStagedProposal(docsRoot, sidecarAbs, ex...`, which may be a Promise
  return withPathLock(sidecarAbs, async () => {
    const lock = draftLockStore.forRoot(docsRoot).checkForMutation(
      { kind: "doc", path: normalizeBundlePath(path) },
      sessionId ?? input.sessionId,
    );
    if (lock.blocked) return { ok: false as const, status: 423, detail: "Draft in progress — another session is editing this file.", held_by: lock.heldBy };
    const existing = await readProposalsSidecar(docsRoot, sidecarAbs);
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
    return appendStagedProposal(docsRoot, sidecarAbs, existing, proposal, lint, trackRollback);
  });
}

export const AcceptBundleProposalInput = Schema.Struct({
  expectedHash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  sessionId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type AcceptBundleProposalInput = typeof AcceptBundleProposalInput.Type
// TODO(port:S-ALIAS) AcceptBundleProposalResult stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
export type AcceptBundleProposalResult =
  | { ok: true; proposal: DocProposal; proposals: ProposalsDocument; proposalsHash: string; doc: DocDocument; hash: string; patchId: string; lint: LintReport; normalization?: { ops: DocOp[]; message: string } }
  | ProposalFailure;

// TODO(port:A-FN): acceptBundleProposal: it returns `accept()`, which may be a Promise
export async function acceptBundleProposal(
  docsRoot: string,
  path: string,
  proposalId: string,
  input: AcceptBundleProposalInput = {},
  options?: {
    lintPhase?: "draft" | "complete";
    onApplied?: (entry: { patchId: string; proposal: DocProposal }) => void;
    onSidecarWritten?: (kind: "proposal" | "annotation", write: SidecarWrite) => void;
  },
): Promise<AcceptBundleProposalResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  const sidecarAbs = proposalSidecarAbs(jsonAbs);
  // The change-set coordinator supplies both hooks and rolls back the whole batch.
  const rollbackHere = !options?.onApplied || !options.onSidecarWritten;
  // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  const accept = () => withPathLock(sidecarAbs, async (): Promise<AcceptBundleProposalResult> => {
    const existing = await readProposalsSidecar(docsRoot, sidecarAbs);
    if (!existing.ok) return existing;
    if (input.expectedHash && input.expectedHash !== existing.hash) return { ok: false as const, status: 409, detail: "Proposals sidecar is stale; reload before accepting.", current_hash: existing.hash ?? undefined, expected_hash: input.expectedHash };
    const index = existing.proposals.proposals.findIndex((item) => item.id === proposalId);
    if (index < 0 || existing.raw === null) return { ok: false as const, status: 404, detail: `Proposal not found: ${proposalId}` };
    const proposal = existing.proposals.proposals[index];
    if (proposal.status !== "staged") return { ok: false as const, status: 409, detail: `Proposal is already ${proposal.status}.` };
    const loaded = await loadDocBundle(docsRoot, path);
    if ("error" in loaded) return { ok: false as const, ...loaded.error };
    if (loaded.docHash !== proposal.baseHash) return { ok: false as const, status: 409, detail: "stale-proposal", current_hash: loaded.docHash, expected_hash: proposal.baseHash };
    let rollbackDoc: (() => Promise<string | undefined>) | undefined;
    const applied = await applyDocOpsToBundle(docsRoot, path, proposal.ops, proposal.baseHash, input.sessionId ?? proposal.sessionId, {
      lintPhase: options?.lintPhase ?? "complete",
      onWritten: rollbackHere ? (rollback) => { rollbackDoc = rollback; } : undefined,
    });
    if (!applied.ok) {
      if (applied.status === 409) return { ...applied, detail: "stale-proposal" };
      return applied;
    }
    const accepted: DocProposal = { ...proposal, status: "accepted", resolvedAt: new Date().toISOString() };
    const proposals: ProposalsDocument = { schemaVersion: 1, proposals: existing.proposals.proposals.map((item, itemIndex) => itemIndex === index ? accepted : item) };
    let proposalWrite: SidecarWrite | undefined;
    let annotationWrite: SidecarWrite | undefined;
    // TODO(port:A-CALLBACK): rollback: convertible: no await or throw in try, no runner in reach, no returned Promise
    const rollback = async (detail: string) => {
      const annotationError = annotationWrite && await rollbackSidecarWrite(docsRoot, annotationWrite);
      const proposalError = proposalWrite && await restoreFileWrite(docsRoot, proposalWrite, "Sidecar");
      const docError = await rollbackDoc?.();
      const errors = [annotationError, proposalError, docError].filter(Boolean);
      return errors.length ? `${detail} Rollback incomplete: ${errors.join("; ")}` : detail;
    };
    let result: AcceptBundleProposalResult;
    try {
      options?.onApplied?.({ patchId: applied.patchId, proposal: accepted });
      const written = await writeProposalsSidecar(docsRoot, sidecarAbs, proposals);
      const write = { path: sidecarAbs, before: existing.raw, after: written.content };
      if (rollbackHere) proposalWrite = write;
      options?.onSidecarWritten?.("proposal", write);
      const attached = accepted.annotationId
        ? await attachAgentRunToAnnotation(docsRoot, path, {
          annotationId: accepted.annotationId,
          sessionId: input.sessionId ?? accepted.sessionId ?? "anonymous",
          patchId: applied.patchId,
          summary: accepted.summary,
          changedIds: accepted.changedBlockIds,
        }, (write) => {
          if (rollbackHere) annotationWrite = write;
          options?.onSidecarWritten?.("annotation", write);
        })
        : undefined;
      result = attached && !attached.ok ? attached : {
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
    } catch (error) {
      if (!rollbackHere) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      const restored = await rollback(detail);
      if (restored !== detail) throw new Error(restored, { cause: error });
      throw error;
    }
    if (!result.ok && rollbackHere) return { ...result, detail: await rollback(result.detail) };
    return result;
  });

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
// TODO(port:S-ALIAS) RejectBundleProposalResult stays a TypeScript type: it uses DocProposal, which stays a TypeScript type.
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

// TODO(port:A-FN): rejectBundleProposal: it returns `withPathLock(sidecarAbs, async () => { const ...`, which may be a Promise
export async function rejectBundleProposal(
  docsRoot: string,
  path: string,
  proposalId: string,
  input: RejectBundleProposalInput = {},
): Promise<RejectBundleProposalResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  const sidecarAbs = proposalSidecarAbs(jsonAbs);
  // TODO(port:A-CALLBACK): withPathLock callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  return withPathLock(sidecarAbs, async () => {
    const existing = await readProposalsSidecar(docsRoot, sidecarAbs);
    if (!existing.ok) return existing;
    if (input.expectedHash && input.expectedHash !== existing.hash) return { ok: false as const, status: 409, detail: "Proposals sidecar is stale; reload before rejecting.", current_hash: existing.hash ?? undefined, expected_hash: input.expectedHash };
    const index = existing.proposals.proposals.findIndex((item) => item.id === proposalId);
    if (index < 0) return { ok: false as const, status: 404, detail: `Proposal not found: ${proposalId}` };
    const proposal = existing.proposals.proposals[index];
    if (proposal.status !== "staged") return { ok: false as const, status: 409, detail: `Proposal is already ${proposal.status}.` };
    const lock = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: normalizeBundlePath(path) }, input.sessionId ?? proposal.sessionId);
    if (lock.blocked) return { ok: false as const, status: 423, detail: "Draft in progress — another session is editing this file.", held_by: lock.heldBy };
    const rejected: DocProposal = { ...proposal, status: "rejected", resolvedAt: new Date().toISOString() };
    const proposals: ProposalsDocument = { schemaVersion: 1, proposals: existing.proposals.proposals.map((item, itemIndex) => itemIndex === index ? rejected : item) };
    const written = await writeProposalsSidecar(docsRoot, sidecarAbs, proposals);
    return { ok: true as const, proposal: rejected, proposals, hash: written.hash };
  });
}
