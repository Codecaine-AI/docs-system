import type { LintReport } from "@codecaine-ai/docs-model/lint";
import { randomUUID } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";

import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";

import { undo_patch } from "../agent-tools";
import { canonicalPathKey, checkDocsPath, docsFs, isDocsPathRefusal } from "@codecaine-ai/docs-index/safe-path";
import { attachAgentRunToAnnotation, resolveBundleAnnotation } from "../doc-ops";
import type { DocsChangeEvent } from "../docs-events";
import { draftLockStore } from "../draft-locks";
import {
  deleteStoredPatch,
  getStoredPatch,
  recordCompoundPatch,
  recordSidecarPatch,
  recordTreePatch,
  withPatchBatch,
} from "../patch-ledger";
import { withPathLock } from "../path-mutex";
import {
  PROPOSALS_SIDECAR_FILENAME,
  acceptBundleProposal,
  getBundleProposals,
  hasActiveSiblingProposal,
  rejectBundleProposal,
  type DocProposal,
} from "../proposal-ops";
import {
  CHANGESETS_DIRECTORY,
  createChangeSetRecord,
  listChangeSetRecords,
  readChangeSetRecord,
  writeChangeSetRecord,
  type ChangeSetSidecarFailure,
  type CreateDocChangeSetInput,
  type DocChangeSet,
  type DocChangeSetConflict,
  type DocChangeSetEntry,
  type DocChangeSetResolvedBy,
  type PositionedDocChangeSetTreeOp,
} from "./changesets-sidecar";
import { createContentHash } from "../content-hash";
import { rollbackSidecarWrite, type SidecarWrite } from "../sidecar-rollback";
import { applyAnnotationMigrations, prepareAnnotationMigrations } from "./annotation-migrations";
import { loadDocBundle } from "../bundle";
import { sha256Hex, withDocWriter } from "../doc-history";
import {
  changeSetWriterName,
  deleteChangeSetJournal,
  changeSetJournalAbs,
  ensureChangeSetRecovery,
  ownProcessStart,
  restorePage,
  writeChangeSetJournal,
  type ChangeSetJournal,
} from "./changeset-journal";
import { executeTreeOp, type TreeOpInverse } from "./tree-ops";
import { Schema } from "effect"

export const DocChangeSetEntryView = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  proposalId: Schema.mutableKey(Schema.String),
  status: Schema.mutableKey(Schema.Literals(["staged", "accepted", "rejected", "missing"])),
  stale: Schema.mutableKey(Schema.Boolean),
  summary: Schema.mutableKey(Schema.String),
  addCount: Schema.mutableKey(Schema.Number),
  delCount: Schema.mutableKey(Schema.Number)
})
export type DocChangeSetEntryView = typeof DocChangeSetEntryView.Type

// TODO(port:S-STRUCT) DocChangeSetView stays a TypeScript type: it intersects `Omit<DocChangeSet, "entries">`, which is not a struct of this file.
export type DocChangeSetView = Omit<DocChangeSet, "entries"> & {
  entries: DocChangeSetEntryView[];
  progress: { accepted: number; total: number };
};

export const ChangeSetFailure = Schema.Struct({
  ok: Schema.mutableKey(Schema.Literal(false)),
  status: Schema.mutableKey(Schema.Number),
  detail: Schema.mutableKey(Schema.String)
})
export type ChangeSetFailure = typeof ChangeSetFailure.Type

// TODO(port:S-STRUCT) ChangeSetAcceptEntryResult stays a TypeScript type: it uses the imported type LintReport.
export type ChangeSetAcceptEntryResult = {
  lint?: LintReport;
  kind: "entry";
  index: number;
  docPath: string;
  proposalId: string;
  ok: boolean;
  status?: number;
  detail?: string;
  patchId?: string;
  skipped?: boolean;
  rolledBack?: boolean;
};

// TODO(port:S-STRUCT) ChangeSetAcceptTreeOpResult stays a TypeScript type: it uses the imported type PositionedDocChangeSetTreeOp.
export type ChangeSetAcceptTreeOpResult = {
  kind: "tree-op";
  index: number;
  position: number;
  op: PositionedDocChangeSetTreeOp;
  ok: boolean;
  status?: number;
  detail?: string;
  failures?: Array<{ sourcePath: string; reason: string }>;
  rolledBack?: boolean;
};

// TODO(port:S-ALIAS) ChangeSetAcceptStepResult stays a TypeScript type: it uses ChangeSetAcceptEntryResult, which stays a TypeScript type.
export type ChangeSetAcceptStepResult =
  | ChangeSetAcceptEntryResult
  | ChangeSetAcceptTreeOpResult;

export const ChangeSetRollbackFailure = Schema.Struct({
  kind: Schema.mutableKey(Schema.Literals(["entry", "tree-op", "proposal", "annotation"])),
  detail: Schema.mutableKey(Schema.String),
  patchId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  docPath: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  proposalId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  failures: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Struct({ sourcePath: Schema.mutableKey(Schema.String), reason: Schema.mutableKey(Schema.String) })))))
})
export type ChangeSetRollbackFailure = typeof ChangeSetRollbackFailure.Type

export type AcceptChangeSetOptions = {
  sessionId?: string;
  publishChange?: (event: DocsChangeEvent) => void;
  /** Who accepts: a person (default), or the merge of the change-set's pull request. */
  resolvedBy?: DocChangeSetResolvedBy;
};

// TODO(port:S-ALIAS) AcceptChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
export type AcceptChangeSetResult =
  | {
      ok: true;
      changeset: DocChangeSetView;
      patchId: string;
      results: ChangeSetAcceptStepResult[];
      annotationFailure?: { status: number; detail: string };
    }
  | (ChangeSetFailure & {
      failedEntry?: DocChangeSetEntry;
      failedTreeOp?: PositionedDocChangeSetTreeOp;
      results: ChangeSetAcceptStepResult[];
      rolledBack: boolean;
      rollbackFailures?: ChangeSetRollbackFailure[];
      conflict?: DocChangeSetConflict;
    });

export const RejectChangeSetEntryResult = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  proposalId: Schema.mutableKey(Schema.String),
  ok: Schema.mutableKey(Schema.Boolean),
  status: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  detail: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  tolerated: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type RejectChangeSetEntryResult = typeof RejectChangeSetEntryResult.Type

// TODO(port:S-ALIAS) RejectChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
export type RejectChangeSetResult =
  | { ok: true; changeset: DocChangeSetView; results: RejectChangeSetEntryResult[] }
  | (ChangeSetFailure & { results?: RejectChangeSetEntryResult[] });

// TODO(port:S-ALIAS) UndoChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
export type UndoChangeSetResult =
  | { ok: true; changeset: DocChangeSetView; undonePatchIds: string[] }
  | (ChangeSetFailure & {
      failedPatchId?: string;
      undonePatchIds?: string[];
      proposalFailures?: ChangeSetRollbackFailure[];
    });

// TODO(port:S-ALIAS) EnrichResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
type EnrichResult =
  | { ok: true; changeset: DocChangeSetView }
  | ChangeSetFailure;

// TODO(port:S-STRUCT) ProposalSidecarWrite stays a TypeScript type: it uses the imported type SidecarWrite.
type ProposalSidecarWrite = { kind: "proposal" | "annotation"; write: SidecarWrite };

// TODO(port:S-STRUCT) AppliedEntry stays a TypeScript type: it uses the imported type DocProposal.
type AppliedEntry = {
  kind: "entry";
  resultIndex: number;
  docPath: string;
  proposalId: string;
  patchId: string;
  proposal: DocProposal;
  sidecarWrites: ProposalSidecarWrite[];
};

// TODO(port:S-STRUCT) AppliedTreeOp stays a TypeScript type: it uses the imported type TreeOpInverse.
type AppliedTreeOp = {
  kind: "tree-op";
  resultIndex: number;
  patchId: string;
  inverse: TreeOpInverse;
};

const AppliedSidecars = Schema.Struct({
  kind: Schema.mutableKey(Schema.Literal("sidecars")),
  patchId: Schema.mutableKey(Schema.String),
  paths: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String)))
})
type AppliedSidecars = typeof AppliedSidecars.Type

// TODO(port:S-STRUCT) AppliedAnnotation stays a TypeScript type: it uses the imported type SidecarWrite.
type AppliedAnnotation = { kind: "annotation"; docPath: string; write: SidecarWrite };

// TODO(port:S-ALIAS) AppliedStep stays a TypeScript type: it uses AppliedEntry, which stays a TypeScript type.
type AppliedStep = AppliedEntry | AppliedTreeOp | AppliedSidecars | AppliedAnnotation;

const AppliedProposalRef = Schema.Struct({
  patchId: Schema.mutableKey(Schema.String),
  docPath: Schema.mutableKey(Schema.String),
  proposalId: Schema.mutableKey(Schema.String)
})
type AppliedProposalRef = typeof AppliedProposalRef.Type

/**
 * The ledger is intentionally process-local, so this companion map may be
 * process-local too. It records which accepted proposals belong to a compound
 * patch, allowing change-set undo to reopen only entries applied by the batch
 * (never an entry accepted earlier through the per-doc escape hatch).
 */
const appliedProposalsByCompoundPatch = new Map<string, AppliedProposalRef[]>();

function proposalCounts(ops: DocOp[]): { addCount: number; delCount: number } {
  let addCount = 0;
  let delCount = 0;
  for (const op of ops) {
    if (op.type === "insertBlock") {
      addCount += 1;
    } else if (op.type === "deleteBlock") {
      delCount += 1;
    } else if (
      op.type === "updateBlock" ||
      op.type === "moveBlock" ||
      op.type === "splitBlock" ||
      op.type === "mergeBlocks"
    ) {
      addCount += 1;
      delCount += 1;
    }
  }
  return { addCount, delCount };
}

// TODO(port:A-FN): enrichChangeSet: convertible: no await or throw in try, no runner in reach, no returned Promise
async function enrichChangeSet(
  docsRoot: string,
  changeset: DocChangeSet,
): Promise<EnrichResult> {
  const entries: DocChangeSetEntryView[] = [];
  for (const entry of changeset.entries) {
    const listed = await getBundleProposals(docsRoot, entry.docPath);
    if (!listed.ok) {
      // A missing/deleted/moved bundle is an honest "missing" entry in the
      // corpus-level view. Corrupt sidecars and other failures still surface.
      if (listed.status === 404) {
        entries.push({
          ...entry,
          status: "missing",
          stale: false,
          summary: "",
          addCount: 0,
          delCount: 0,
        });
        continue;
      }
      return { ok: false, status: listed.status, detail: listed.detail };
    }
    const proposal = listed.proposals.find((candidate) => candidate.id === entry.proposalId);
    if (!proposal) {
      entries.push({
        ...entry,
        status: "missing",
        stale: false,
        summary: "",
        addCount: 0,
        delCount: 0,
      });
      continue;
    }
    entries.push({
      ...entry,
      status: proposal.status,
      stale: proposal.stale,
      summary: proposal.summary,
      ...proposalCounts(proposal.ops),
    });
  }
  return {
    ok: true,
    changeset: {
      ...changeset,
      entries,
      progress: {
        accepted: entries.filter((entry) => entry.status === "accepted").length,
        total: entries.length,
      },
    },
  };
}

function normalizedPath(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "");
}

function touchesPath(changeset: DocChangeSet, path: string): boolean {
  const target = normalizedPath(path);
  return changeset.entries.some((entry) => normalizedPath(entry.docPath) === target) ||
    changeset.treeOps.some((op) => {
      if (op.kind === "move-doc") {
        return normalizedPath(op.from) === target || normalizedPath(op.to) === target;
      }
      return normalizedPath(op.docPath) === target;
    }) || changeset.annotationMigrations?.some((migration) =>
      normalizedPath(migration.fromDocPath) === target ||
      normalizedPath(migration.toDocPath) === target) === true;
}

/** The first doc path the change-set names that the project's `exclude` globs match, if any. */
function excludedChangeSetPath(docsRoot: string, input: CreateDocChangeSetInput): string | undefined {
  // Shape validation stays with createChangeSetRecord; malformed input is skipped here.
  const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);
  const paths: unknown[] = [
    ...list(input.entries).map((entry) => entry?.docPath),
    ...list(input.treeOps).flatMap((op) => (op?.kind === "move-doc" ? [op.from, op.to] : [op?.docPath])),
    ...list(input.annotationMigrations).flatMap((migration) => [migration?.fromDocPath, migration?.toDocPath]),
  ];
  // Judged by the docs-root chokepoint, lexically and at the canonical location on
  // disk (a 403: excluded, or carried out of the root); malformed paths stay 400s below.
  return paths.find((path): path is string => {
    if (typeof path !== "string") return false;
    const checked = checkDocsPath(docsRoot, path, "read");
    return !checked.ok && checked.status === 403;
  }) as
    | string
    | undefined;
}

// TODO(port:A-FN): createChangeSet: it returns `enrichChangeSet(docsRoot, created.changeset)`, which may be a Promise
export async function createChangeSet(
  docsRoot: string,
  input: CreateDocChangeSetInput,
  onRecordCreated?: () => void,
): Promise<{ ok: true; changeset: DocChangeSetView } | ChangeSetFailure> {
  const excluded = excludedChangeSetPath(docsRoot, input);
  if (excluded !== undefined) {
    return { ok: false, status: 403, detail: `Path is excluded from this docs project: ${excluded}` };
  }
  const created = await createChangeSetRecord(docsRoot, input);
  if (!created.ok) return created;
  onRecordCreated?.();
  return enrichChangeSet(docsRoot, created.changeset);
}

// TODO(port:A-FN): listChangeSets: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function listChangeSets(
  docsRoot: string,
  path?: string,
): Promise<{ ok: true; changesets: DocChangeSetView[] } | ChangeSetFailure> {
  const listed = await listChangeSetRecords(docsRoot);
  if (!listed.ok) return listed;
  const changesets: DocChangeSetView[] = [];
  for (const record of listed.changesets) {
    if (path !== undefined && !touchesPath(record, path)) continue;
    const enriched = await enrichChangeSet(docsRoot, record);
    if (!enriched.ok) return enriched;
    changesets.push(enriched.changeset);
  }
  return { ok: true, changesets };
}

// TODO(port:A-FN): getChangeSet: it returns `enrichChangeSet(docsRoot, loaded.changeset)`, which may be a Promise
export async function getChangeSet(
  docsRoot: string,
  id: string,
): Promise<{ ok: true; changeset: DocChangeSetView } | ChangeSetFailure> {
  const loaded = await readChangeSetRecord(docsRoot, id);
  if (!loaded.ok) return loaded;
  return enrichChangeSet(docsRoot, loaded.changeset);
}

function lockPaths(changeset: DocChangeSet): string[] {
  const paths = new Set<string>();
  for (const entry of changeset.entries) paths.add(normalizedPath(entry.docPath));
  for (const op of changeset.treeOps) {
    if (op.kind === "move-doc") {
      paths.add(normalizedPath(op.from));
      paths.add(normalizedPath(op.to));
    } else {
      paths.add(normalizedPath(op.docPath));
    }
  }
  for (const migration of changeset.annotationMigrations ?? []) {
    paths.add(normalizedPath(migration.fromDocPath));
    paths.add(normalizedPath(migration.toDocPath));
  }
  return [...paths].sort((left, right) => left.localeCompare(right));
}

// TODO(port:A-FN): withOrderedSentinelLocks: it returns `acquire(0)`, which may be a Promise
async function withOrderedSentinelLocks<T>(
  docsRoot: string,
  paths: string[],
  fn: () => Promise<T>,
): Promise<T> {
  const root = resolve(docsRoot);
  const acquire = (index: number): Promise<T> => {
    if (index >= paths.length) return fn();
    const key = join(
      root,
      CHANGESETS_DIRECTORY,
      `.lock--${paths[index].replaceAll("/", "--")}`,
    );
    return withPathLock(key, () => acquire(index + 1));
  };
  return acquire(0);
}

const ProposalStatusMutationResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) })])
type ProposalStatusMutationResult = typeof ProposalStatusMutationResult.Type

// TODO(port:A-FN): reopenProposal: it returns `withPathLock(sidecarAbs, async (): Promise<Pr...`, which may be a Promise
/** Reopens an accepted proposal after its doc inverse has been replayed. */
async function reopenProposal(
  docsRoot: string,
  docPath: string,
  proposalId: string,
): Promise<ProposalStatusMutationResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${docPath}` };
  const sidecarAbs = join(dirname(jsonAbs), PROPOSALS_SIDECAR_FILENAME);
  // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  return withPathLock(sidecarAbs, async (): Promise<ProposalStatusMutationResult> => {
    let raw: string;
    try {
      raw = await docsFs(docsRoot).readFile(sidecarAbs, "utf8");
    } catch {
      return { ok: false, status: 404, detail: `Proposals sidecar not found: ${docPath}` };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, status: 422, detail: `Proposals sidecar is not valid JSON: ${docPath}` };
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray((parsed as { proposals?: unknown }).proposals)
    ) {
      return { ok: false, status: 422, detail: `Proposals sidecar failed schema validation: ${docPath}` };
    }
    let found = false;
    const proposals = (parsed as { proposals: unknown[] }).proposals.map((value) => {
      if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== proposalId) {
        return value;
      }
      found = true;
      const proposal: Record<string, unknown> = {
        ...(value as Record<string, unknown>),
        status: "staged",
      };
      delete proposal.resolvedAt;
      return proposal;
    });
    if (!found) {
      return { ok: false, status: 404, detail: `Proposal not found: ${proposalId}` };
    }
    const content = `${JSON.stringify({ ...(parsed as object), proposals }, null, 2)}\n`;
    await docsFs(docsRoot).atomicWrite(sidecarAbs, content);
    return { ok: true };
  });
}

function treeMutationPaths(op: PositionedDocChangeSetTreeOp): string[] {
  if (op.kind === "move-doc") return [op.from, op.to];
  return [op.docPath];
}

function resultFailure(
  status: number,
  detail: string,
  record: DocChangeSet,
  results: ChangeSetAcceptStepResult[],
  failedEntry?: DocChangeSetEntry,
  failedTreeOp?: PositionedDocChangeSetTreeOp,
): AcceptChangeSetResult {
  return {
    ok: false,
    status,
    detail,
    ...(failedEntry ? { failedEntry } : {}),
    ...(failedTreeOp ? { failedTreeOp } : {}),
    results,
    rolledBack: true,
  };
}

/** One lock per change-set record: accept, reject and bind read, change and write it under it. */
function withChangeSetLock<T>(docsRoot: string, id: string, fn: () => Promise<T>): Promise<T> {
  return withPathLock(join(resolve(docsRoot), CHANGESETS_DIRECTORY, `.record-lock--${id}`), fn);
}

// TODO(port:A-FN): preflightEntries: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * Every check an entry's accept would make, before the first write: the page and its proposals sidecar read, the
 * proposal exists, it is staged (or accepted earlier), and its base is the live page. A page a tree op of the
 * change-set makes or moves is skipped (its proposal is staged against that page). `refusal` is the first entry
 * that cannot apply for a reason other than a stale base.
 */
async function preflightEntries(
  docsRoot: string,
  record: DocChangeSet,
): Promise<{ stale: DocChangeSetConflict["pages"]; refusal?: { entry: DocChangeSetEntry; status: number; detail: string; page: DocChangeSetConflict["pages"][number] } }> {
  const treePaths = new Set(record.treeOps.flatMap((op) => treeMutationPaths(op).map(normalizedPath)));
  const stale: DocChangeSetConflict["pages"] = [];
  let refusal: { entry: DocChangeSetEntry; status: number; detail: string; page: DocChangeSetConflict["pages"][number] } | undefined;
  for (const entry of record.entries) {
    if (treePaths.has(normalizedPath(entry.docPath))) continue;
    const live = await loadDocBundle(docsRoot, entry.docPath);
    const liveHash = "error" in live ? null : live.docHash;
    const listed = await getBundleProposals(docsRoot, entry.docPath);
    if (!listed.ok) {
      refusal ??= { entry, status: listed.status, detail: listed.detail, page: { docPath: entry.docPath, baseHash: "", liveHash } };
      continue;
    }
    const proposal = listed.proposals.find((candidate) => candidate.id === entry.proposalId);
    if (!proposal) {
      refusal ??= { entry, status: 404, detail: `Proposal not found: ${entry.proposalId}`, page: { docPath: entry.docPath, baseHash: "", liveHash } };
      continue;
    }
    if (proposal.status === "accepted") continue;
    if (proposal.status !== "staged") {
      refusal ??= { entry, status: 409, detail: `Proposal is already ${proposal.status}.`, page: { docPath: entry.docPath, baseHash: proposal.baseHash, liveHash } };
      continue;
    }
    if (proposal.stale) stale.push({ docPath: entry.docPath, baseHash: proposal.baseHash, liveHash });
  }
  return { stale, ...(refusal ? { refusal } : {}) };
}

// TODO(port:A-FN): journalEntries: convertible: no await or throw in try, no runner in reach, no returned Promise
/** The journal entries of an apply: each entry's base and the raw hash of its page before any write. */
async function journalEntries(docsRoot: string, record: DocChangeSet): Promise<ChangeSetJournal["entries"]> {
  const entries: ChangeSetJournal["entries"] = [];
  for (const entry of record.entries) {
    const listed = await getBundleProposals(docsRoot, entry.docPath);
    const proposal = listed.ok ? listed.proposals.find((candidate) => candidate.id === entry.proposalId) : undefined;
    const live = await loadDocBundle(docsRoot, entry.docPath);
    entries.push({
      docPath: entry.docPath,
      proposalId: entry.proposalId,
      baseHash: proposal?.baseHash ?? null,
      beforeHash: "error" in live ? null : sha256Hex(live.rawBytes),
      // Accepted before this run (the per-page escape hatch): done, and never reopened by recovery.
      done: proposal?.status === "accepted",
      ...(proposal?.status === "accepted" ? { preAccepted: true } : {}),
    });
  }
  return entries;
}

// TODO(port:A-FN): acceptChangeSet: it returns `withChangeSetLock(docsRoot, id, () => withDoc...`, which may be a Promise
export async function acceptChangeSet(
  docsRoot: string,
  id: string,
  options: AcceptChangeSetOptions = {},
): Promise<AcceptChangeSetResult> {
  // A journal a stopped process left behind is recovered before any new apply.
  await ensureChangeSetRecovery(docsRoot);
  const initial = await readChangeSetRecord(docsRoot, id);
  if (!initial.ok) {
    return { ...initial, results: [], rolledBack: true };
  }
  return withChangeSetLock(docsRoot, id, () =>
    withDocWriter(changeSetWriterName(id), () => acceptChangeSetLocked(docsRoot, id, initial.changeset, options)));
}

// TODO(port:A-FN): acceptChangeSetLocked: it returns `withOrderedSentinelLocks(docsRoot, lockPaths(...`, which may be a Promise
async function acceptChangeSetLocked(
  docsRoot: string,
  id: string,
  initial: DocChangeSet,
  options: AcceptChangeSetOptions,
): Promise<AcceptChangeSetResult> {
  // One patch batch: the ledger drops none of this accept's inverses while it runs, so rollback can undo every step.
  // TODO(port:A-CALLBACK): withPatchBatch callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  return withOrderedSentinelLocks(docsRoot, lockPaths(initial), () => withPatchBatch(docsRoot, async (keepPatch) => {
    const loaded = await readChangeSetRecord(docsRoot, id);
    if (!loaded.ok) return { ...loaded, results: [], rolledBack: true };
    const record = loaded.changeset;
    if (record.status !== "open") {
      return {
        ok: false,
        status: 409,
        detail: `Change-set is already ${record.status}.`,
        results: [],
        rolledBack: true,
      };
    }

    // A journal recovery kept (its conflict needs a person) is never replaced: the conflict stays on record.
    const kept = changeSetJournalAbs(docsRoot, record.id);
    if (kept && (await docsFs(docsRoot).readFile(kept).then(() => true, () => false))) {
      return {
        ok: false,
        status: 409,
        detail: "A recovery kept this change-set's journal: a person must resolve its conflict (or reject it) first.",
        ...(record.conflict ? { conflict: record.conflict } : {}),
        results: [],
        rolledBack: true,
      };
    }

    // A stale base, or any other refusal an entry would meet, refuses the whole accept before the first write:
    // the change-set stays open with a conflict, and no page changes.
    const { stale, refusal } = await preflightEntries(docsRoot, record);
    if (refusal) {
      const conflict: DocChangeSetConflict = {
        at: new Date().toISOString(),
        detail: `${refusal.entry.docPath}: ${refusal.detail}`,
        pages: [refusal.page],
      };
      await writeChangeSetRecord(docsRoot, { ...record, conflict });
      return { ok: false, status: refusal.status, detail: refusal.detail, conflict, failedEntry: refusal.entry, results: [], rolledBack: true };
    }
    if (stale.length > 0) {
      const conflict: DocChangeSetConflict = {
        at: new Date().toISOString(),
        detail: `${stale.length} page(s) changed since the change-set was staged: ${stale.map((page) => page.docPath).join(", ")}.`,
        pages: stale,
      };
      await writeChangeSetRecord(docsRoot, { ...record, conflict });
      const failedEntry = record.entries.find((entry) => entry.docPath === stale[0]!.docPath);
      return { ok: false, status: 409, detail: "stale-proposal", conflict, ...(failedEntry ? { failedEntry } : {}), results: [], rolledBack: true };
    }

    const preparedMigrations = await prepareAnnotationMigrations(
      docsRoot,
      record.annotationMigrations ?? [],
    );
    if (!Array.isArray(preparedMigrations)) {
      return { ...preparedMigrations, results: [], rolledBack: true };
    }

    const results: ChangeSetAcceptStepResult[] = [];
    const applied: AppliedStep[] = [];
    const patchIds: string[] = [];
    const changedIdsByPath = new Map<string, Set<string>>();
    const appliedProposalRefs: AppliedProposalRef[] = [];

    // The apply journal goes to disk before the first page write (changeset-journal.ts).
    const journal: ChangeSetJournal = {
      id: record.id,
      startedAt: new Date().toISOString(),
      resolvedBy: options.resolvedBy ?? "person",
      entries: await journalEntries(docsRoot, record),
      treeOpsDone: [],
      treeOpsStarted: [],
      migrationsDone: false,
      owner: { pid: process.pid, startedAt: new Date().toISOString(), processStart: ownProcessStart() ?? undefined },
    };
    try {
      await writeChangeSetJournal(docsRoot, journal);
    } catch (error) {
      return { ok: false, status: isDocsPathRefusal(error) ? error.status : 500, detail: `Could not write the apply journal: ${error instanceof Error ? error.message : String(error)}`, results: [], rolledBack: true };
    }

    // TODO(port:A-CALLBACK): journalProgress: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
    /** Writes the journal's progress; the failure's detail, or undefined. */
    const journalProgress = async (): Promise<string | undefined> => {
      try {
        await writeChangeSetJournal(docsRoot, journal);
        return undefined;
      } catch (error) {
        const detail = `Could not write the apply journal: ${error instanceof Error ? error.message : String(error)}`;
        console.error(`[docs-changesets] ${record.id}: ${detail}`);
        return detail;
      }
    };

    const notePathMutation = (path: string, changedIds: string[] = []) => {
      const existing = changedIdsByPath.get(path) ?? new Set<string>();
      for (const changedId of changedIds) existing.add(changedId);
      changedIdsByPath.set(path, existing);
    };

    // TODO(port:A-CALLBACK): rollback: convertible: no await or throw in try, no runner in reach, no returned Promise
    const rollback = async (
      failure: AcceptChangeSetResult,
    ): Promise<AcceptChangeSetResult> => {
      if (failure.ok) return failure;
      // Marked before the first undo: a stop inside the rollback is never recovered as an apply.
      journal.rollingBack = true;
      await journalProgress();
      const rollbackFailures: ChangeSetRollbackFailure[] = [];
      // Once a later write conflicts, matching an older snapshot cannot prove ownership.
      const blockedSidecars = new Set<string>();
      // TODO(port:A-CALLBACK): restoreSidecar: it sits inside a ported function, and a runner must not run inside an Effect
      const restoreSidecar = async (write: SidecarWrite) => {
        const key = canonicalPathKey(write.path);
        if (blockedSidecars.has(key)) return `A later rollback could not restore ${relative(docsRoot, write.path)}`;
        const detail = await rollbackSidecarWrite(docsRoot, write);
        if (detail) blockedSidecars.add(key);
        return detail;
      };
      for (const step of [...applied].reverse()) {
        if (step.kind === "annotation") {
          const detail = await restoreSidecar(step.write);
          if (detail) rollbackFailures.push({ kind: "annotation", docPath: step.docPath, detail });
          continue;
        }
        const blockedMigration = step.kind === "sidecars" &&
          step.paths.some((path) => blockedSidecars.has(canonicalPathKey(path)));
        const inverse = step.kind === "tree-op" ? step.inverse : undefined;
        const createdDir = inverse?.kind === "restore-created-doc"
          ? canonicalPathKey(resolve(docsRoot, inverse.docPath))
          : undefined;
        const blockedCreate = createdDir && [...blockedSidecars].some((path) => path.startsWith(`${createdDir}${sep}`));
        if (inverse?.kind === "move-doc") {
          const from = canonicalPathKey(resolve(docsRoot, inverse.from));
          const to = canonicalPathKey(resolve(docsRoot, inverse.to));
          for (const path of [...blockedSidecars]) {
            if (path.startsWith(`${from}${sep}`)) blockedSidecars.add(to + path.slice(from.length));
          }
        }
        const undone = blockedMigration || blockedCreate
          ? { ok: false as const, detail: "A later rollback could not restore a sidecar needed by this step." }
          : await undo_patch(docsRoot, step.patchId).catch((error: unknown) => ({
            ok: false as const,
            detail: error instanceof Error ? error.message : String(error),
          }));
        if (!undone.ok) {
          rollbackFailures.push({
            kind: step.kind === "sidecars" ? "annotation" : step.kind,
            patchId: step.patchId,
            ...(step.kind === "entry" ? { docPath: step.docPath, proposalId: step.proposalId } : {}),
            detail: undone.detail,
          });
          if (step.kind === "sidecars") {
            for (const path of step.paths) blockedSidecars.add(canonicalPathKey(path));
          } else {
            results[step.resultIndex].rolledBack = false;
            if (step.kind === "entry") {
              for (const { write } of step.sidecarWrites) blockedSidecars.add(canonicalPathKey(write.path));
            }
          }
          continue;
        }
        if (step.kind === "sidecars") continue;
        const failuresBeforeStep = rollbackFailures.length;
        if (step.kind === "entry") {
          for (const { kind, write } of [...step.sidecarWrites].reverse()) {
            const detail = await restoreSidecar(write);
            if (detail) rollbackFailures.push({ kind, patchId: step.patchId, docPath: step.docPath, proposalId: step.proposalId, detail });
          }
        }
        results[step.resultIndex].rolledBack = rollbackFailures.length === failuresBeforeStep;
      }
      // Undo by inverse ops can serialize a page differently (key order), which would leave every base stale:
      // each page this accept wrote goes back to its exact bytes before the accept, from the page history.
      for (const entry of [...journal.entries].reverse()) {
        if (entry.preAccepted) continue;
        const detail = await restorePage(docsRoot, record.id, entry).catch((error: unknown) => error instanceof Error ? error.message : String(error));
        if (detail) rollbackFailures.push({ kind: "entry", docPath: entry.docPath, proposalId: entry.proposalId, detail });
      }
      // A full rollback spends the journal; a partial one keeps it, so the next start puts the pages back.
      if (rollbackFailures.length === 0) await deleteChangeSetJournal(docsRoot, record.id).catch(() => undefined);
      let conflict: DocChangeSetConflict | undefined;
      if (failure.status === 409 && failure.detail === "stale-proposal" && failure.failedEntry) {
        const page = failure.failedEntry.docPath;
        conflict = { at: new Date().toISOString(), detail: `${page} changed since the change-set was staged.`, pages: [{ docPath: page, baseHash: "", liveHash: null }] };
        const listed = await getBundleProposals(docsRoot, page);
        const proposal = listed.ok ? listed.proposals.find((candidate) => candidate.id === failure.failedEntry!.proposalId) : undefined;
        const live = await loadDocBundle(docsRoot, page);
        conflict.pages[0] = { docPath: page, baseHash: proposal?.baseHash ?? "", liveHash: "error" in live ? null : live.docHash };
        await writeChangeSetRecord(docsRoot, { ...record, conflict });
      }
      return {
        ...failure,
        rolledBack: rollbackFailures.length === 0,
        ...(rollbackFailures.length > 0 ? { rollbackFailures } : {}),
        ...(conflict ? { conflict } : {}),
      };
    };

    for (let position = 0; position <= record.entries.length; position += 1) {
      for (const [treeIndex, op] of record.treeOps.entries()) {
        if (op.position !== position) continue;
        const actor = options.sessionId ?? record.sessionId;
        const blocked = treeMutationPaths(op)
          .map((path) => ({
            path,
            check: draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: normalizedPath(path) }, actor),
          }))
          .find((candidate) => candidate.check.blocked);
        if (blocked) {
          const detail = "Draft in progress — another session is editing this file.";
          results.push({
            kind: "tree-op",
            index: treeIndex,
            position,
            op,
            ok: false,
            status: 423,
            detail,
          });
          return rollback(resultFailure(423, detail, record, results, undefined, op));
        }
        // The intent goes to the journal before the op runs: a stop during or right after it is seen at recovery.
        journal.treeOpsStarted = [...(journal.treeOpsStarted ?? []), treeIndex];
        {
          const progress = await journalProgress();
          if (progress) return rollback(resultFailure(500, progress, record, results, undefined, op));
        }
        // A tree op that throws (after earlier page writes) still goes through the rollback.
        const executed = await executeTreeOp(docsRoot, op).catch((error: unknown): Awaited<ReturnType<typeof executeTreeOp>> => ({
          ok: false as const,
          status: isDocsPathRefusal(error) ? error.status : 500,
          detail: error instanceof Error ? error.message : String(error),
        }));
        const resultIndex = results.length;
        if (!executed.ok) {
          results.push({
            kind: "tree-op",
            index: treeIndex,
            position,
            op,
            ok: false,
            status: executed.status,
            detail: executed.detail,
            ...(executed.failures ? { failures: executed.failures } : {}),
          });
          return rollback(
            resultFailure(executed.status, executed.detail, record, results, undefined, op),
          );
        }
        results.push({
          kind: "tree-op",
          index: treeIndex,
          position,
          op,
          ok: true,
          ...("failures" in executed && executed.failures
            ? { failures: executed.failures }
            : {}),
        });
        const patchId = randomUUID();
        recordTreePatch(patchId, executed.inverse, docsRoot);
        patchIds.push(patchId);
        journal.treeOpsDone.push(treeIndex);
        // Register the step for rollback before the progress write, so a failed write also undoes this op.
        applied.push({ kind: "tree-op", resultIndex, patchId, inverse: executed.inverse });
        for (const path of treeMutationPaths(op)) notePathMutation(path);
        // A progress write that fails rolls back every step so far: no page stays changed with the record open.
        const progress = await journalProgress();
        if (progress) return rollback(resultFailure(500, progress, record, results, undefined, op));
      }

      if (position === record.entries.length) continue;
      const entry = record.entries[position];
      const listed = await getBundleProposals(docsRoot, entry.docPath).catch((error: unknown) => ({
        ok: false as const,
        status: isDocsPathRefusal(error) ? error.status : 500,
        detail: error instanceof Error ? error.message : String(error),
      }));
      if (!listed.ok) {
        results.push({
          kind: "entry",
          index: position,
          ...entry,
          ok: false,
          status: listed.status,
          detail: listed.detail,
        });
        return rollback(resultFailure(listed.status, listed.detail, record, results, entry));
      }
      const proposal = listed.proposals.find((candidate) => candidate.id === entry.proposalId);
      if (!proposal) {
        const detail = `Proposal not found: ${entry.proposalId}`;
        results.push({ kind: "entry", index: position, ...entry, ok: false, status: 404, detail });
        return rollback(resultFailure(404, detail, record, results, entry));
      }
      if (proposal.status === "accepted") {
        results.push({ kind: "entry", index: position, ...entry, ok: true, skipped: true });
        continue;
      }
      if (proposal.status !== "staged") {
        const detail = `Proposal is already ${proposal.status}.`;
        results.push({ kind: "entry", index: position, ...entry, ok: false, status: 409, detail });
        return rollback(resultFailure(409, detail, record, results, entry));
      }

      // A merge empties its source before deleting it. That temporary source
      // is a draft; the surviving destination still passes the complete gate.
      let finalPath = entry.docPath;
      let deletedLater = false;
      for (const op of [...record.treeOps].sort((a, b) => a.position - b.position)) {
        if (op.position <= position) continue;
        if (op.kind === "move-doc" && (finalPath === op.from || finalPath.startsWith(`${op.from}/`))) {
          finalPath = op.to + finalPath.slice(op.from.length);
        }
        if (op.kind === "delete-doc" && (finalPath === op.docPath || finalPath.startsWith(`${op.docPath}/`))) {
          deletedLater = true;
          break;
        }
      }
      const resultIndex = results.length;
      const sidecarWrites: ProposalSidecarWrite[] = [];
      const accepted = await acceptBundleProposal(docsRoot, entry.docPath, entry.proposalId, {
        sessionId: options.sessionId ?? record.sessionId,
      }, {
        lintPhase: deletedLater ? "draft" : "complete",
        onApplied: ({ patchId, proposal }) => {
          applied.push({ kind: "entry", resultIndex, ...entry, patchId, proposal, sidecarWrites });
        },
        onSidecarWritten: (kind, write) => sidecarWrites.push({ kind, write }),
      }).catch((error: unknown) => ({
        ok: false as const,
        status: isDocsPathRefusal(error) ? error.status : 500,
        detail: error instanceof Error ? error.message : String(error),
        lint: undefined,
      }));
      if (!accepted.ok) {
        results.push({
          kind: "entry",
          index: position,
          ...entry,
          ok: false,
          status: accepted.status,
          detail: accepted.detail,
          lint: accepted.lint,
        });
        return rollback(
          resultFailure(accepted.status, accepted.detail, record, results, entry),
        );
      }
      results.push({
        kind: "entry",
        index: position,
        ...entry,
        ok: true,
        patchId: accepted.patchId,
        lint: accepted.lint,
      });
      patchIds.push(accepted.patchId);
      journal.entries[position]!.done = true;
      const progress = await journalProgress();
      if (progress) return rollback(resultFailure(500, progress, record, results, entry));
      appliedProposalRefs.push({
        patchId: accepted.patchId,
        docPath: entry.docPath,
        proposalId: entry.proposalId,
      });
      notePathMutation(entry.docPath, accepted.proposal.changedBlockIds);
    }

    const compoundPatchId = randomUUID();
    if (preparedMigrations.length > 0) {
      // Started first: a stop inside the moves is a conflict at recovery, never a silent apply.
      journal.migrationsStarted = true;
      const progress = await journalProgress();
      if (progress) return rollback(resultFailure(500, progress, record, results));
    }
    const migrated = await applyAnnotationMigrations(docsRoot, preparedMigrations);
    if (!migrated.ok) {
      return rollback(resultFailure(migrated.status, migrated.detail, record, results));
    }
    // Register the annotation moves for rollback before the progress write, so a failed write also undoes them.
    const migrationPatchId = migrated.files.length > 0 ? randomUUID() : undefined;
    if (migrationPatchId) {
      recordSidecarPatch(migrationPatchId, migrated.files, docsRoot);
      patchIds.push(migrationPatchId);
      applied.push({ kind: "sidecars", patchId: migrationPatchId, paths: migrated.files.map((file) => resolve(docsRoot, file.path)) });
    }
    // The annotation moves are a step of the apply too: recovery calls the apply done only after this mark.
    journal.migrationsDone = true;
    {
      const progress = await journalProgress();
      if (progress) return rollback(resultFailure(500, progress, record, results));
    }

    let annotationFailure: { status: number; detail: string } | undefined;
    let annotationWrite: SidecarWrite | undefined;
    if (record.annotationId && record.annotationDocPath) {
      const changedIds = [...new Set(
        applied
          .filter((step): step is AppliedEntry => step.kind === "entry")
          .flatMap((step) => step.proposal.changedBlockIds),
      )];
      const effectiveAnnotationPath = migrated.migratedAnnotationPaths.get(record.annotationId) ??
        record.annotationDocPath;
      try {
        const attached = await attachAgentRunToAnnotation(docsRoot, effectiveAnnotationPath, {
          annotationId: record.annotationId,
          sessionId: options.sessionId ?? record.sessionId ?? "anonymous",
          patchId: compoundPatchId,
          summary: record.summary,
          changedIds,
        }, (write) => {
          annotationWrite = write;
          applied.push({ kind: "annotation", docPath: effectiveAnnotationPath, write });
        });
        if (!attached.ok) annotationFailure = { status: attached.status, detail: attached.detail };
      } catch (error) {
        const status = isDocsPathRefusal(error) ? error.status : 500;
        const detail = error instanceof Error ? error.message : String(error);
        return rollback(resultFailure(status, detail, record, results));
      }
    }

    recordCompoundPatch(compoundPatchId, patchIds, docsRoot);
    keepPatch(compoundPatchId);
    const resolved: DocChangeSet = {
      ...record,
      status: "applied",
      resolvedAt: new Date().toISOString(),
      resolvedBy: journal.resolvedBy,
      compoundPatchId,
    };
    delete resolved.conflict;
    const written = await writeChangeSetRecord(docsRoot, resolved);
    if (!written.ok) {
      deleteStoredPatch(compoundPatchId, docsRoot);
      return rollback(resultFailure(written.status, written.detail, record, results));
    }
    // Applied: the journal is spent. A stop before this line is recovered as "every entry done".
    await deleteChangeSetJournal(docsRoot, record.id).catch(() => undefined);
    if (migrationPatchId && annotationWrite) {
      // Normal undo still treats migration and the final annotation attachment as one patch.
      const path = relative(resolve(docsRoot), annotationWrite.path).split(sep).join("/");
      const migratedFile = migrated.files.find((file) => file.path === path);
      if (migratedFile?.hashAfterApply === createContentHash(annotationWrite.before.toString("utf8"))) {
        migratedFile.hashAfterApply = createContentHash(annotationWrite.after);
        recordSidecarPatch(migrationPatchId, migrated.files, docsRoot);
      }
    }
    appliedProposalsByCompoundPatch.set(compoundPatchId, appliedProposalRefs);

    for (const [path, changedIds] of changedIdsByPath) {
      options.publishChange?.({
        path,
        changedIds: [...changedIds],
        patchId: compoundPatchId,
        actor: options.sessionId ?? record.sessionId ?? "anonymous",
      });
    }
    options.publishChange?.({
      path: "",
      changedIds: [],
      patchId: compoundPatchId,
      actor: options.sessionId ?? record.sessionId ?? "anonymous",
    });

    const enriched = await enrichChangeSet(docsRoot, resolved);
    if (!enriched.ok) {
      // The mutation already committed; do not manufacture a failed accept.
      return {
        ok: true,
        changeset: {
          ...resolved,
          entries: record.entries.map((entry) => ({
            ...entry,
            status: "missing" as const,
            stale: false,
            summary: "",
            addCount: 0,
            delCount: 0,
          })),
          progress: { accepted: 0, total: record.entries.length },
        },
        patchId: compoundPatchId,
        results,
        ...(annotationFailure ? { annotationFailure } : {}),
      };
    }
    return {
      ok: true,
      changeset: enriched.changeset,
      patchId: compoundPatchId,
      results,
      ...(annotationFailure ? { annotationFailure } : {}),
    };
  }));
}

// TODO(port:A-FN): rejectChangeSet: it returns `withChangeSetLock(docsRoot, id, () => rejectC...`, which may be a Promise
export async function rejectChangeSet(
  docsRoot: string,
  id: string,
  options: { sessionId?: string; resolvedBy?: DocChangeSetResolvedBy } = {},
): Promise<RejectChangeSetResult> {
  await ensureChangeSetRecovery(docsRoot);
  return withChangeSetLock(docsRoot, id, () => rejectChangeSetLocked(docsRoot, id, options));
}

// TODO(port:A-FN): rejectChangeSetLocked: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function rejectChangeSetLocked(
  docsRoot: string,
  id: string,
  options: { sessionId?: string; resolvedBy?: DocChangeSetResolvedBy },
): Promise<RejectChangeSetResult> {
  const loaded = await readChangeSetRecord(docsRoot, id);
  if (!loaded.ok) return loaded;
  if (loaded.changeset.status !== "open") {
    return { ok: false, status: 409, detail: `Change-set is already ${loaded.changeset.status}.` };
  }

  const results: RejectChangeSetEntryResult[] = [];
  for (const entry of loaded.changeset.entries) {
    const rejected = await rejectBundleProposal(docsRoot, entry.docPath, entry.proposalId, {
      sessionId: options.sessionId ?? loaded.changeset.sessionId,
    });
    if (!rejected.ok) {
      const tolerated = rejected.status === 404 || rejected.status === 409;
      results.push({ ...entry, ok: false, status: rejected.status, detail: rejected.detail, tolerated });
      if (!tolerated) return { ok: false, status: rejected.status, detail: rejected.detail, results };
      continue;
    }
    const annotationId = rejected.proposal.annotationId;
    if (annotationId && !hasActiveSiblingProposal(rejected.proposals, rejected.proposal)) {
      try {
        await resolveBundleAnnotation(
          docsRoot,
          entry.docPath,
          annotationId,
          undefined,
          options.sessionId ?? loaded.changeset.sessionId,
          "Rejected in review.",
        );
      } catch {
        // Annotation closure is best-effort; this proposal reject already succeeded.
      }
    }
    results.push({ ...entry, ok: true });
  }

  const declined: DocChangeSet = {
    ...loaded.changeset,
    status: "declined",
    resolvedAt: new Date().toISOString(),
    resolvedBy: options.resolvedBy ?? "person",
  };
  // A declined change-set holds no open conflict.
  delete declined.conflict;
  const written = await writeChangeSetRecord(docsRoot, declined);
  if (!written.ok) return { ...written, results };
  // A journal kept for a person (a conflict) is spent: the change-set will not apply again.
  await deleteChangeSetJournal(docsRoot, id).catch(() => undefined);
  const enriched = await enrichChangeSet(docsRoot, declined);
  if (!enriched.ok) return { ...enriched, results };
  return { ok: true, changeset: enriched.changeset, results };
}

// TODO(port:S-ALIAS) BindChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
export type BindChangeSetResult =
  | { ok: true; changeset: DocChangeSetView }
  | ChangeSetFailure;

// TODO(port:A-FN): bindChangeSetPullRequest: it returns `withChangeSetLock(docsRoot, id, async (): Pro...`, which may be a Promise
/** Binds an open change-set to the pull request of its branch. */
export async function bindChangeSetPullRequest(
  docsRoot: string,
  id: string,
  prUrl: string,
): Promise<BindChangeSetResult> {
  const url = prUrl.trim();
  // Only a GitHub pull request URL: the app renders pr_url as a link, so no other scheme, host or userinfo may land.
  if (!isGitHubPullRequestUrl(url)) {
    return { ok: false, status: 400, detail: "pr_url must be a GitHub pull request URL, https://github.com/<owner>/<repo>/pull/<number>." };
  }
  await ensureChangeSetRecovery(docsRoot);
  // TODO(port:A-CALLBACK): withChangeSetLock callback: it returns `enrichChangeSet(docsRoot, written.changeset)`, which may be a Promise
  return withChangeSetLock(docsRoot, id, async (): Promise<BindChangeSetResult> => {
    const loaded = await readChangeSetRecord(docsRoot, id);
    if (!loaded.ok) return loaded;
    if (loaded.changeset.status !== "open") {
      return { ok: false, status: 409, detail: `Change-set is already ${loaded.changeset.status}.` };
    }
    const written = await writeChangeSetRecord(docsRoot, { ...loaded.changeset, prUrl: url });
    if (!written.ok) return written;
    return enrichChangeSet(docsRoot, written.changeset);
  });
}

function deriveAppliedProposalRefs(record: DocChangeSet, patchIds: string[]): AppliedProposalRef[] {
  const usedEntries = new Set<number>();
  const refs: AppliedProposalRef[] = [];
  for (const patchId of patchIds) {
    const stored = getStoredPatch(patchId);
    if (!stored || stored.kind !== "doc") continue;
    const index = record.entries.findIndex(
      (entry, entryIndex) => !usedEntries.has(entryIndex) && entry.docPath === stored.path,
    );
    if (index < 0) continue;
    usedEntries.add(index);
    refs.push({ patchId, ...record.entries[index] });
  }
  return refs;
}

// TODO(port:A-FN): undoChangeSet: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function undoChangeSet(
  docsRoot: string,
  id: string,
  _options: { sessionId?: string } = {},
): Promise<UndoChangeSetResult> {
  const loaded = await readChangeSetRecord(docsRoot, id);
  if (!loaded.ok) return loaded;
  const record = loaded.changeset;
  if (record.status !== "applied" || !record.compoundPatchId) {
    return { ok: false, status: 409, detail: "Change-set is not applied." };
  }
  const compound = getStoredPatch(record.compoundPatchId, docsRoot);
  if (!compound || compound.kind !== "compound") {
    return { ok: false, status: 404, detail: `No live compound patch found: ${record.compoundPatchId}` };
  }
  const proposalRefs = appliedProposalsByCompoundPatch.get(record.compoundPatchId) ??
    deriveAppliedProposalRefs(record, compound.patchIds);

  const undone = await undo_patch(docsRoot, record.compoundPatchId);
  const undonePatchIds = undone.ok
    ? (undone.kind === "compound" ? undone.undonePatchIds : [])
    : (undone.undonePatchIds ?? []);
  const proposalFailures: ChangeSetRollbackFailure[] = [];
  for (const patchId of undonePatchIds) {
    const ref = proposalRefs.find((candidate) => candidate.patchId === patchId);
    if (!ref) continue;
    const reopened = await reopenProposal(docsRoot, ref.docPath, ref.proposalId);
    if (!reopened.ok) {
      proposalFailures.push({
        kind: "proposal",
        docPath: ref.docPath,
        proposalId: ref.proposalId,
        detail: reopened.detail,
      });
    }
  }
  if (!undone.ok) {
    return {
      ok: false,
      status: undone.status,
      detail: undone.detail,
      failedPatchId: undone.failedPatchId,
      undonePatchIds,
      ...(proposalFailures.length > 0 ? { proposalFailures } : {}),
    };
  }

  const reopened: DocChangeSet = { ...record, status: "open" };
  delete reopened.resolvedAt;
  delete reopened.resolvedBy;
  delete reopened.compoundPatchId;
  const written = await writeChangeSetRecord(docsRoot, reopened);
  if (!written.ok) {
    return {
      ...written,
      undonePatchIds,
      ...(proposalFailures.length > 0 ? { proposalFailures } : {}),
    };
  }
  appliedProposalsByCompoundPatch.delete(record.compoundPatchId);
  const enriched = await enrichChangeSet(docsRoot, reopened);
  if (!enriched.ok) {
    return {
      ...enriched,
      undonePatchIds,
      ...(proposalFailures.length > 0 ? { proposalFailures } : {}),
    };
  }
  return { ok: true, changeset: enriched.changeset, undonePatchIds };
}

// Preserve the sidecar failure in the public type graph for consumers that
// want to distinguish schema/I/O errors without importing the sidecar module.
export type { ChangeSetSidecarFailure, CreateDocChangeSetInput };

/** True for https://github.com/<owner>/<repo>/pull/<number> with no userinfo, port, query or fragment. */
export function isGitHubPullRequestUrl(value: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  return url.protocol === "https:" && url.host === "github.com" && url.username === "" && url.password === ""
    && url.search === "" && url.hash === "" && /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/.test(url.pathname);
}
