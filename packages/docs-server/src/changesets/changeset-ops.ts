import type { LintReport } from "@codecaine-ai/docs-model/lint";
import { randomUUID } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";

import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";

import { undo_patch, type UndoPatchResult } from "../agent-tools";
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
  readChangeSetRecordEffect,
  writeChangeSetRecordEffect,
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
  deleteChangeSetJournalEffect,
  changeSetJournalAbs,
  ensureChangeSetRecovery,
  ownProcessStart,
  restorePage,
  writeChangeSetJournalEffect,
  type ChangeSetJournal,
} from "./changeset-journal";
import { executeTreeOpEffect, type ExecuteTreeOpResult, type TreeOpInverse } from "./tree-ops";
import { invariant } from "../lib/invariant";
import { Cause, Console, Effect, Schema } from "effect"

import { attempt, messageOf, originalError, parseJson, runFacade, withOrderedLocks, type Unanswered } from "./promise-boundary";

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

// Port note (S-STRUCT): DocChangeSetView stays a TypeScript type: it intersects `Omit<DocChangeSet, "entries">`, which is not a struct of this file.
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

// Port note (S-STRUCT): ChangeSetAcceptEntryResult stays a TypeScript type: it uses the imported type LintReport.
export type ChangeSetAcceptEntryResult = {
  lint?: LintReport | undefined;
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

// Port note (S-STRUCT): ChangeSetAcceptTreeOpResult stays a TypeScript type: it uses the imported type PositionedDocChangeSetTreeOp.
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

// Port note (S-ALIAS): ChangeSetAcceptStepResult stays a TypeScript type: it uses ChangeSetAcceptEntryResult, which stays a TypeScript type.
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

// Port note (S-ALIAS): AcceptChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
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

// Port note (S-ALIAS): RejectChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
export type RejectChangeSetResult =
  | { ok: true; changeset: DocChangeSetView; results: RejectChangeSetEntryResult[] }
  | (ChangeSetFailure & { results?: RejectChangeSetEntryResult[] });

// Port note (S-ALIAS): UndoChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
export type UndoChangeSetResult =
  | { ok: true; changeset: DocChangeSetView; undonePatchIds: string[] }
  | (ChangeSetFailure & {
      failedPatchId?: string | undefined;
      undonePatchIds?: string[];
      proposalFailures?: ChangeSetRollbackFailure[];
    });

// Port note (S-ALIAS): EnrichResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
type EnrichResult =
  | { ok: true; changeset: DocChangeSetView }
  | ChangeSetFailure;

// Port note (S-STRUCT): ProposalSidecarWrite stays a TypeScript type: it uses the imported type SidecarWrite.
type ProposalSidecarWrite = { kind: "proposal" | "annotation"; write: SidecarWrite };

// Port note (S-STRUCT): AppliedEntry stays a TypeScript type: it uses the imported type DocProposal.
type AppliedEntry = {
  kind: "entry";
  resultIndex: number;
  docPath: string;
  proposalId: string;
  patchId: string;
  proposal: DocProposal;
  sidecarWrites: ProposalSidecarWrite[];
};

// Port note (S-STRUCT): AppliedTreeOp stays a TypeScript type: it uses the imported type TreeOpInverse.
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

// Port note (S-STRUCT): AppliedAnnotation stays a TypeScript type: it uses the imported type SidecarWrite.
type AppliedAnnotation = { kind: "annotation"; docPath: string; write: SidecarWrite };

// Port note (S-ALIAS): AppliedStep stays a TypeScript type: it uses AppliedEntry, which stays a TypeScript type.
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

const enrichChangeSet = Effect.fn("enrichChangeSet")(function* (
  docsRoot: string,
  changeset: DocChangeSet,
): Effect.fn.Return<EnrichResult, Unanswered> {
  const entries: DocChangeSetEntryView[] = [];
  for (const entry of changeset.entries) {
    const listed = yield* attempt(() => getBundleProposals(docsRoot, entry.docPath));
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
});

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

const createChangeSetEffect = Effect.fn("createChangeSet")(function* (
  docsRoot: string,
  input: CreateDocChangeSetInput,
  onRecordCreated: (() => void) | undefined,
): Effect.fn.Return<{ ok: true; changeset: DocChangeSetView } | ChangeSetFailure, Unanswered> {
  const excluded = excludedChangeSetPath(docsRoot, input);
  if (excluded !== undefined) {
    return { ok: false, status: 403, detail: `Path is excluded from this docs project: ${excluded}` };
  }
  const created = yield* attempt(() => createChangeSetRecord(docsRoot, input));
  if (!created.ok) return created;
  onRecordCreated?.();
  return yield* enrichChangeSet(docsRoot, created.changeset);
});

export async function createChangeSet(
  docsRoot: string,
  input: CreateDocChangeSetInput,
  onRecordCreated?: () => void,
): Promise<{ ok: true; changeset: DocChangeSetView } | ChangeSetFailure> {
  return runFacade(createChangeSetEffect(docsRoot, input, onRecordCreated));
}

const listChangeSetsEffect = Effect.fn("listChangeSets")(function* (
  docsRoot: string,
  path: string | undefined,
): Effect.fn.Return<{ ok: true; changesets: DocChangeSetView[] } | ChangeSetFailure, Unanswered> {
  const listed = yield* attempt(() => listChangeSetRecords(docsRoot));
  if (!listed.ok) return listed;
  const changesets: DocChangeSetView[] = [];
  for (const record of listed.changesets) {
    if (path !== undefined && !touchesPath(record, path)) continue;
    const enriched = yield* enrichChangeSet(docsRoot, record);
    if (!enriched.ok) return enriched;
    changesets.push(enriched.changeset);
  }
  return { ok: true, changesets };
});

export async function listChangeSets(
  docsRoot: string,
  path?: string,
): Promise<{ ok: true; changesets: DocChangeSetView[] } | ChangeSetFailure> {
  return runFacade(listChangeSetsEffect(docsRoot, path));
}

const getChangeSetEffect = Effect.fn("getChangeSet")(function* (
  docsRoot: string,
  id: string,
): Effect.fn.Return<{ ok: true; changeset: DocChangeSetView } | ChangeSetFailure, Unanswered> {
  const loaded = yield* readChangeSetRecordEffect(docsRoot, id);
  if (!loaded.ok) return loaded;
  return yield* enrichChangeSet(docsRoot, loaded.changeset);
});

export async function getChangeSet(
  docsRoot: string,
  id: string,
): Promise<{ ok: true; changeset: DocChangeSetView } | ChangeSetFailure> {
  return runFacade(getChangeSetEffect(docsRoot, id));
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

/** Runs `fn` holding the sentinel lock of each path, in order: a Promise lock adapter, it runs no Effect itself. */
function withOrderedSentinelLocks<T>(
  docsRoot: string,
  paths: string[],
  fn: () => Promise<T>,
): Promise<T> {
  const root = resolve(docsRoot);
  return withOrderedLocks(paths.map((path) => join(root, CHANGESETS_DIRECTORY, `.lock--${path.replaceAll("/", "--")}`)), fn);
}

const ProposalStatusMutationResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) })])
type ProposalStatusMutationResult = typeof ProposalStatusMutationResult.Type

/** The locked part of reopenProposal: read the sidecar, set the proposal back to staged, write it. */
const reopenProposalLocked = Effect.fn("reopenProposal")(function* (
  docsRoot: string,
  docPath: string,
  proposalId: string,
  sidecarAbs: string,
): Effect.fn.Return<ProposalStatusMutationResult, Unanswered> {
  const read = yield* attempt(() => docsFs(docsRoot).readFile(sidecarAbs, "utf8")).pipe(
    Effect.map((raw) => ({ raw })),
    Effect.orElseSucceed(() => null),
  );
  if (read === null) return { ok: false, status: 404, detail: `Proposals sidecar not found: ${docPath}` };
  const json = parseJson(read.raw);
  if (!json) return { ok: false, status: 422, detail: `Proposals sidecar is not valid JSON: ${docPath}` };
  const parsed = json.value;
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
  yield* attempt(() => docsFs(docsRoot).atomicWrite(sidecarAbs, content));
  return { ok: true };
});

/** Runs the locked reopen once under the Promise path mutex of the sidecar. */
function reopenUnderLock(docsRoot: string, docPath: string, proposalId: string, sidecarAbs: string): Promise<ProposalStatusMutationResult> {
  return withPathLock(sidecarAbs, () => runFacade(reopenProposalLocked(docsRoot, docPath, proposalId, sidecarAbs)));
}

/** Reopens an accepted proposal after its doc inverse has been replayed. */
function reopenProposal(
  docsRoot: string,
  docPath: string,
  proposalId: string,
): Effect.Effect<ProposalStatusMutationResult, Unanswered> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return Effect.succeed({ ok: false, status: 400, detail: `Invalid docs path: ${docPath}` });
  const sidecarAbs = join(dirname(jsonAbs), PROPOSALS_SIDECAR_FILENAME);
  return attempt(() => reopenUnderLock(docsRoot, docPath, proposalId, sidecarAbs));
}

function treeMutationPaths(op: PositionedDocChangeSetTreeOp): string[] {
  if (op.kind === "move-doc") return [op.from, op.to];
  return [op.docPath];
}

/**
 * Every path an entry's page has during the apply: the entry's own path first, then back through each page move that
 * runs before the entry, to the path before the change-set (last). A page the change-set creates starts at its create.
 */
function entryPaths(record: DocChangeSet, entry: DocChangeSetEntry): string[] {
  const index = record.entries.findIndex((item) => item.docPath === entry.docPath && item.proposalId === entry.proposalId);
  const paths = [entry.docPath];
  let path = normalizedPath(entry.docPath);
  const ran = record.treeOps.filter((op) => op.position <= index).sort((a, b) => a.position - b.position).reverse();
  for (const op of ran) {
    if (op.kind === "create-doc" && normalizedPath(op.docPath) === path) break;
    if (op.kind !== "move-doc") continue;
    const to = normalizedPath(op.to);
    if (path !== to && !path.startsWith(`${to}/`)) continue;
    path = normalizedPath(op.from) + path.slice(to.length);
    paths.push(path);
  }
  return paths;
}

/** Runs `run` where the entry's proposal is now: at the entry's path, or (on a 404) at a path its page moves from. */
const atEntryPage = Effect.fn("atEntryPage")(function* <A extends { ok: true } | { ok: false; status: number }>(
  record: DocChangeSet,
  entry: DocChangeSetEntry,
  run: (docPath: string) => Effect.Effect<A, Unanswered>,
): Effect.fn.Return<{ docPath: string; result: A }, Unanswered> {
  let docPath = entry.docPath;
  let result = yield* run(docPath);
  for (const earlier of entryPaths(record, entry).slice(1)) {
    if (result.ok || result.status !== 404) break;
    docPath = earlier;
    result = yield* run(docPath);
  }
  return { docPath, result };
});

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

/** The journal owner's start stamp, when `ps` reports one: a journal without it is never skipped as owned. */
function ownerProcessStart(): { processStart?: string } {
  const processStart = ownProcessStart();
  return processStart === null ? {} : { processStart };
}

/** The result a step registered at `index` before it ran its rollback-relevant work. */
function resultAt(results: ChangeSetAcceptStepResult[], index: number): ChangeSetAcceptStepResult {
  const result = results[index];
  invariant(result !== undefined, "a step's result index names a result pushed before it");
  return result;
}

/**
 * Every check an entry's accept would make, before the first write: the page and its proposals sidecar read, the
 * proposal exists, it is staged (or accepted earlier), and its base is the live page. A page a tree op of the
 * change-set makes or moves is skipped (its proposal is staged against that page). `refusal` is the first entry
 * that cannot apply for a reason other than a stale base.
 */
const preflightEntries = Effect.fn("preflightEntries")(function* (
  docsRoot: string,
  record: DocChangeSet,
): Effect.fn.Return<{ stale: DocChangeSetConflict["pages"]; refusal?: { entry: DocChangeSetEntry; status: number; detail: string; page: DocChangeSetConflict["pages"][number] } }, Unanswered> {
  const treePaths = new Set(record.treeOps.flatMap((op) => treeMutationPaths(op).map(normalizedPath)));
  const stale: DocChangeSetConflict["pages"] = [];
  let refusal: { entry: DocChangeSetEntry; status: number; detail: string; page: DocChangeSetConflict["pages"][number] } | undefined;
  for (const entry of record.entries) {
    if (treePaths.has(normalizedPath(entry.docPath))) continue;
    const live = yield* attempt(() => loadDocBundle(docsRoot, entry.docPath));
    const liveHash = "error" in live ? null : live.docHash;
    const listed = yield* attempt(() => getBundleProposals(docsRoot, entry.docPath));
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
});

/** The journal entries of an apply: each entry's base and the raw hash of its page before any write. */
const journalEntries = Effect.fn("journalEntries")(function* (docsRoot: string, record: DocChangeSet): Effect.fn.Return<ChangeSetJournal["entries"], Unanswered> {
  const entries: ChangeSetJournal["entries"] = [];
  for (const entry of record.entries) {
    const homePath = entryPaths(record, entry).at(-1)!;
    const listed = yield* attempt(() => getBundleProposals(docsRoot, homePath));
    const proposal = listed.ok ? listed.proposals.find((candidate) => candidate.id === entry.proposalId) : undefined;
    const live = yield* attempt(() => loadDocBundle(docsRoot, homePath));
    entries.push({
      docPath: entry.docPath,
      ...(homePath !== entry.docPath ? { homePath } : {}),
      proposalId: entry.proposalId,
      baseHash: proposal?.baseHash ?? null,
      beforeHash: "error" in live ? null : sha256Hex(live.rawBytes),
      // Accepted before this run (the per-page escape hatch): done, and never reopened by recovery.
      done: proposal?.status === "accepted",
      ...(proposal?.status === "accepted" ? { preAccepted: true } : {}),
    });
  }
  return entries;
});

// The facade of the accept: recovery, the record lock and the writer context are Promise wrappers, and the locked
// apply runs its Effect once inside them.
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

function acceptChangeSetLocked(
  docsRoot: string,
  id: string,
  initial: DocChangeSet,
  options: AcceptChangeSetOptions,
): Promise<AcceptChangeSetResult> {
  // One patch batch: the ledger drops none of this accept's inverses while it runs, so rollback can undo every step.
  return withOrderedSentinelLocks(docsRoot, lockPaths(initial), () => withPatchBatch(docsRoot, (keepPatch) =>
    runFacade(applyChangeSet(docsRoot, id, options, keepPatch))));
}

/** The status and detail of a failed call, as the accept answers it: a refusal keeps its status, else 500. */
function failedCall(error: Unanswered): { ok: false; status: number; detail: string } {
  const cause = error.cause;
  return { ok: false, status: isDocsPathRefusal(cause) ? cause.status : 500, detail: messageOf(cause) };
}

/** The apply of an accept, inside every lock and the patch batch. */
const applyChangeSet = Effect.fn("acceptChangeSet")(function* (
  docsRoot: string,
  id: string,
  options: AcceptChangeSetOptions,
  keepPatch: (patchId: string) => void,
): Effect.fn.Return<AcceptChangeSetResult, Unanswered> {
    const loaded = yield* readChangeSetRecordEffect(docsRoot, id);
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
    if (kept && (yield* attempt(() => docsFs(docsRoot).readFile(kept)).pipe(Effect.as(true), Effect.orElseSucceed(() => false)))) {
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
    const { stale, refusal } = yield* preflightEntries(docsRoot, record);
    if (refusal) {
      const conflict: DocChangeSetConflict = {
        at: new Date().toISOString(),
        detail: `${refusal.entry.docPath}: ${refusal.detail}`,
        pages: [refusal.page],
      };
      yield* writeChangeSetRecordEffect(docsRoot, { ...record, conflict });
      return { ok: false, status: refusal.status, detail: refusal.detail, conflict, failedEntry: refusal.entry, results: [], rolledBack: true };
    }
    if (stale.length > 0) {
      const conflict: DocChangeSetConflict = {
        at: new Date().toISOString(),
        detail: `${stale.length} page(s) changed since the change-set was staged: ${stale.map((page) => page.docPath).join(", ")}.`,
        pages: stale,
      };
      yield* writeChangeSetRecordEffect(docsRoot, { ...record, conflict });
      const failedEntry = record.entries.find((entry) => entry.docPath === stale[0]!.docPath);
      return { ok: false, status: 409, detail: "stale-proposal", conflict, ...(failedEntry ? { failedEntry } : {}), results: [], rolledBack: true };
    }

    const preparedMigrations = yield* attempt(() => prepareAnnotationMigrations(
      docsRoot,
      record.annotationMigrations ?? [],
    ));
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
      entries: yield* journalEntries(docsRoot, record),
      treeOpsDone: [],
      treeOpsStarted: [],
      migrationsDone: false,
      owner: { pid: process.pid, startedAt: new Date().toISOString(), ...ownerProcessStart() },
    };
    const journalRefused = yield* writeChangeSetJournalEffect(docsRoot, journal).pipe(
      Effect.as(null),
      Effect.catch((failure) => {
        const error = originalError(failure);
        return Effect.succeed({ status: isDocsPathRefusal(error) ? error.status : 500, detail: `Could not write the apply journal: ${messageOf(error)}` });
      }),
    );
    if (journalRefused) return { ok: false, status: journalRefused.status, detail: journalRefused.detail, results: [], rolledBack: true };

    /** Writes the journal's progress; the failure's detail, or undefined. */
    const journalProgress = Effect.suspend(() => writeChangeSetJournalEffect(docsRoot, journal)).pipe(
      Effect.as(undefined),
      Effect.catch((failure) => {
        const detail = `Could not write the apply journal: ${messageOf(originalError(failure))}`;
        return Console.error(`[docs-changesets] ${record.id}: ${detail}`).pipe(Effect.as(detail));
      }),
    );

    const notePathMutation = (path: string, changedIds: string[] = []) => {
      const existing = changedIdsByPath.get(path) ?? new Set<string>();
      for (const changedId of changedIds) existing.add(changedId);
      changedIdsByPath.set(path, existing);
    };

    const rollback = (
      failure: AcceptChangeSetResult,
    ): Effect.Effect<AcceptChangeSetResult, Unanswered> => Effect.gen(function* () {
      if (failure.ok) return failure;
      // Marked before the first undo: a stop inside the rollback is never recovered as an apply.
      journal.rollingBack = true;
      yield* journalProgress;
      const rollbackFailures: ChangeSetRollbackFailure[] = [];
      // Once a later write conflicts, matching an older snapshot cannot prove ownership.
      const blockedSidecars = new Set<string>();
      const restoreSidecar = (write: SidecarWrite): Effect.Effect<string | undefined, Unanswered> => Effect.gen(function* () {
        const key = canonicalPathKey(write.path);
        if (blockedSidecars.has(key)) return `A later rollback could not restore ${relative(docsRoot, write.path)}`;
        const detail = yield* attempt(() => rollbackSidecarWrite(docsRoot, write));
        if (detail) blockedSidecars.add(key);
        return detail;
      });
      for (const step of [...applied].reverse()) {
        if (step.kind === "annotation") {
          const detail = yield* restoreSidecar(step.write);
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
          : yield* attempt(() => undo_patch(docsRoot, step.patchId)).pipe(
            Effect.catchTag("Unanswered", (error) => Effect.succeed({
              ok: false as const,
              detail: messageOf(error.cause),
            })),
          );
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
            resultAt(results, step.resultIndex).rolledBack = false;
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
            const detail = yield* restoreSidecar(write);
            if (detail) rollbackFailures.push({ kind, patchId: step.patchId, docPath: step.docPath, proposalId: step.proposalId, detail });
          }
        }
        resultAt(results, step.resultIndex).rolledBack = rollbackFailures.length === failuresBeforeStep;
      }
      // Undo by inverse ops can serialize a page differently (key order), which would leave every base stale:
      // each page this accept wrote goes back to its exact bytes before the accept, from the page history.
      for (const entry of [...journal.entries].reverse()) {
        if (entry.preAccepted) continue;
        const detail = yield* attempt(() => restorePage(docsRoot, record.id, entry)).pipe(
          Effect.catchTag("Unanswered", (error) => Effect.succeed(messageOf(error.cause))),
        );
        if (detail) rollbackFailures.push({ kind: "entry", docPath: entry.docPath, proposalId: entry.proposalId, detail });
      }
      // A full rollback spends the journal; a partial one keeps it, so the next start puts the pages back.
      if (rollbackFailures.length === 0) yield* deleteChangeSetJournalEffect(docsRoot, record.id).pipe(Effect.ignore);
      let conflict: DocChangeSetConflict | undefined;
      const failedEntry = failure.failedEntry;
      if (failure.status === 409 && failure.detail === "stale-proposal" && failedEntry) {
        const page = failedEntry.docPath;
        const staleConflict: DocChangeSetConflict = { at: new Date().toISOString(), detail: `${page} changed since the change-set was staged.`, pages: [{ docPath: page, baseHash: "", liveHash: null }] };
        conflict = staleConflict;
        const listed = yield* attempt(() => getBundleProposals(docsRoot, page));
        const proposal = listed.ok ? listed.proposals.find((candidate) => candidate.id === failedEntry.proposalId) : undefined;
        const live = yield* attempt(() => loadDocBundle(docsRoot, page));
        staleConflict.pages[0] = { docPath: page, baseHash: proposal?.baseHash ?? "", liveHash: "error" in live ? null : live.docHash };
        yield* writeChangeSetRecordEffect(docsRoot, { ...record, conflict: staleConflict });
      }
      return {
        ...failure,
        rolledBack: rollbackFailures.length === 0,
        ...(rollbackFailures.length > 0 ? { rollbackFailures } : {}),
        ...(conflict ? { conflict } : {}),
      };
    });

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
          return yield* rollback(resultFailure(423, detail, record, results, undefined, op));
        }
        // The intent goes to the journal before the op runs: a stop during or right after it is seen at recovery.
        journal.treeOpsStarted = [...(journal.treeOpsStarted ?? []), treeIndex];
        {
          const progress = yield* journalProgress;
          if (progress) return yield* rollback(resultFailure(500, progress, record, results, undefined, op));
        }
        // A tree op that throws (after earlier page writes) still goes through the rollback.
        const executed = yield* executeTreeOpEffect(docsRoot, op).pipe(
          Effect.catchCause((cause): Effect.Effect<ExecuteTreeOpResult> => {
            const error = originalError(Cause.squash(cause));
            return Effect.succeed({
              ok: false as const,
              status: isDocsPathRefusal(error) ? error.status : 500,
              detail: messageOf(error),
            });
          }),
        );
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
          return yield* rollback(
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
        const progress = yield* journalProgress;
        if (progress) return yield* rollback(resultFailure(500, progress, record, results, undefined, op));
      }

      if (position === record.entries.length) continue;
      const entry = record.entries[position];
      invariant(entry !== undefined, "an entry position below the entry count names an entry");
      const listed = yield* attempt(() => getBundleProposals(docsRoot, entry.docPath)).pipe(
        Effect.catchTag("Unanswered", (error) => Effect.succeed(failedCall(error))),
      );
      if (!listed.ok) {
        results.push({
          kind: "entry",
          index: position,
          ...entry,
          ok: false,
          status: listed.status,
          detail: listed.detail,
        });
        return yield* rollback(resultFailure(listed.status, listed.detail, record, results, entry));
      }
      const proposal = listed.proposals.find((candidate) => candidate.id === entry.proposalId);
      if (!proposal) {
        const detail = `Proposal not found: ${entry.proposalId}`;
        results.push({ kind: "entry", index: position, ...entry, ok: false, status: 404, detail });
        return yield* rollback(resultFailure(404, detail, record, results, entry));
      }
      if (proposal.status === "accepted") {
        results.push({ kind: "entry", index: position, ...entry, ok: true, skipped: true });
        continue;
      }
      if (proposal.status !== "staged") {
        const detail = `Proposal is already ${proposal.status}.`;
        results.push({ kind: "entry", index: position, ...entry, ok: false, status: 409, detail });
        return yield* rollback(resultFailure(409, detail, record, results, entry));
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
      const acceptSessionId = options.sessionId ?? record.sessionId;
      const accepted = yield* attempt(() => acceptBundleProposal(docsRoot, entry.docPath, entry.proposalId, {
        ...(acceptSessionId !== undefined ? { sessionId: acceptSessionId } : {}),
      }, {
        lintPhase: deletedLater ? "draft" : "complete",
        onApplied: ({ patchId, proposal }) => {
          applied.push({ kind: "entry", resultIndex, ...entry, patchId, proposal, sidecarWrites });
        },
        onSidecarWritten: (kind, write) => sidecarWrites.push({ kind, write }),
      })).pipe(
        Effect.catchTag("Unanswered", (error) => Effect.succeed({ ...failedCall(error), lint: undefined })),
      );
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
        return yield* rollback(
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
      const progress = yield* journalProgress;
      if (progress) return yield* rollback(resultFailure(500, progress, record, results, entry));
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
      const progress = yield* journalProgress;
      if (progress) return yield* rollback(resultFailure(500, progress, record, results));
    }
    const migrated = yield* attempt(() => applyAnnotationMigrations(docsRoot, preparedMigrations));
    if (!migrated.ok) {
      return yield* rollback(resultFailure(migrated.status, migrated.detail, record, results));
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
      const progress = yield* journalProgress;
      if (progress) return yield* rollback(resultFailure(500, progress, record, results));
    }

    let annotationFailure: { status: number; detail: string } | undefined;
    let annotationWrite: SidecarWrite | undefined;
    const annotationId = record.annotationId;
    if (annotationId && record.annotationDocPath) {
      const changedIds = [...new Set(
        applied
          .filter((step): step is AppliedEntry => step.kind === "entry")
          .flatMap((step) => step.proposal.changedBlockIds),
      )];
      const effectiveAnnotationPath = migrated.migratedAnnotationPaths.get(annotationId) ??
        record.annotationDocPath;
      const attachedOrFailed = yield* attempt(() => attachAgentRunToAnnotation(docsRoot, effectiveAnnotationPath, {
          annotationId,
          sessionId: options.sessionId ?? record.sessionId ?? "anonymous",
          patchId: compoundPatchId,
          summary: record.summary,
          changedIds,
        }, (write) => {
          annotationWrite = write;
          applied.push({ kind: "annotation", docPath: effectiveAnnotationPath, write });
        })).pipe(
          Effect.map((attached) => ({ attached })),
          Effect.catchTag("Unanswered", (error) => Effect.succeed({ failed: failedCall(error) })),
        );
      if ("failed" in attachedOrFailed) {
        return yield* rollback(resultFailure(attachedOrFailed.failed.status, attachedOrFailed.failed.detail, record, results));
      }
      const attached = attachedOrFailed.attached;
      if (!attached.ok) annotationFailure = { status: attached.status, detail: attached.detail };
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
    const written = yield* writeChangeSetRecordEffect(docsRoot, resolved);
    if (!written.ok) {
      deleteStoredPatch(compoundPatchId, docsRoot);
      return yield* rollback(resultFailure(written.status, written.detail, record, results));
    }
    // Applied: the journal is spent. A stop before this line is recovered as "every entry done".
    yield* deleteChangeSetJournalEffect(docsRoot, record.id).pipe(Effect.ignore);
    const finalAnnotationWrite: SidecarWrite | undefined = annotationWrite;
    if (migrationPatchId && finalAnnotationWrite) {
      // Normal undo still treats migration and the final annotation attachment as one patch.
      const path = relative(resolve(docsRoot), finalAnnotationWrite.path).split(sep).join("/");
      const migratedFile = migrated.files.find((file) => file.path === path);
      if (migratedFile?.hashAfterApply === createContentHash(finalAnnotationWrite.before.toString("utf8"))) {
        migratedFile.hashAfterApply = createContentHash(finalAnnotationWrite.after);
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

    const enriched = yield* enrichChangeSet(docsRoot, resolved);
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
});

// The facade of the reject: recovery and the record lock are Promise wrappers, and the locked reject runs its
// Effect once inside them.
export async function rejectChangeSet(
  docsRoot: string,
  id: string,
  options: { sessionId?: string; resolvedBy?: DocChangeSetResolvedBy } = {},
): Promise<RejectChangeSetResult> {
  await ensureChangeSetRecovery(docsRoot);
  return withChangeSetLock(docsRoot, id, () => runFacade(rejectChangeSetLocked(docsRoot, id, options)));
}

const rejectChangeSetLocked = Effect.fn("rejectChangeSet")(function* (
  docsRoot: string,
  id: string,
  options: { sessionId?: string; resolvedBy?: DocChangeSetResolvedBy },
): Effect.fn.Return<RejectChangeSetResult, Unanswered> {
  const loaded = yield* readChangeSetRecordEffect(docsRoot, id);
  if (!loaded.ok) return loaded;
  if (loaded.changeset.status !== "open") {
    return { ok: false, status: 409, detail: `Change-set is already ${loaded.changeset.status}.` };
  }

  const results: RejectChangeSetEntryResult[] = [];
  for (const entry of loaded.changeset.entries) {
    const rejectSessionId = options.sessionId ?? loaded.changeset.sessionId;
    const { docPath, result: rejected } = yield* atEntryPage(loaded.changeset, entry, (path) =>
      attempt(() => rejectBundleProposal(docsRoot, path, entry.proposalId, {
        ...(rejectSessionId !== undefined ? { sessionId: rejectSessionId } : {}),
      })));
    if (!rejected.ok) {
      const tolerated = rejected.status === 404 || rejected.status === 409;
      results.push({ ...entry, ok: false, status: rejected.status, detail: rejected.detail, tolerated });
      if (!tolerated) return { ok: false, status: rejected.status, detail: rejected.detail, results };
      continue;
    }
    const annotationId = rejected.proposal.annotationId;
    if (annotationId && !hasActiveSiblingProposal(rejected.proposals, rejected.proposal)) {
      // Annotation closure is best-effort; this proposal reject already succeeded.
      yield* attempt(() => resolveBundleAnnotation(
        docsRoot,
        docPath,
        annotationId,
        undefined,
        options.sessionId ?? loaded.changeset.sessionId,
        "Rejected in review.",
      )).pipe(Effect.ignore);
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
  const written = yield* writeChangeSetRecordEffect(docsRoot, declined);
  if (!written.ok) return { ...written, results };
  // A journal kept for a person (a conflict) is spent: the change-set will not apply again.
  yield* deleteChangeSetJournalEffect(docsRoot, id).pipe(Effect.ignore);
  const enriched = yield* enrichChangeSet(docsRoot, declined);
  if (!enriched.ok) return { ...enriched, results };
  return { ok: true, changeset: enriched.changeset, results };
});

// Port note (S-ALIAS): BindChangeSetResult stays a TypeScript type: it uses DocChangeSetView, which stays a TypeScript type.
export type BindChangeSetResult =
  | { ok: true; changeset: DocChangeSetView }
  | ChangeSetFailure;

const bindLocked = Effect.fn("bindChangeSetPullRequest")(function* (
  docsRoot: string,
  id: string,
  url: string,
): Effect.fn.Return<BindChangeSetResult, Unanswered> {
  const loaded = yield* readChangeSetRecordEffect(docsRoot, id);
  if (!loaded.ok) return loaded;
  if (loaded.changeset.status !== "open") {
    return { ok: false, status: 409, detail: `Change-set is already ${loaded.changeset.status}.` };
  }
  const written = yield* writeChangeSetRecordEffect(docsRoot, { ...loaded.changeset, prUrl: url });
  if (!written.ok) return written;
  return yield* enrichChangeSet(docsRoot, written.changeset);
});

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
  // The record lock is a Promise wrapper: the facade runs the locked Effect once inside it.
  return withChangeSetLock(docsRoot, id, () => runFacade(bindLocked(docsRoot, id, url)));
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
    const entry = record.entries[index];
    if (index < 0 || entry === undefined) continue;
    usedEntries.add(index);
    refs.push({ patchId, ...entry });
  }
  return refs;
}

const undoChangeSetEffect = Effect.fn("undoChangeSet")(function* (
  docsRoot: string,
  id: string,
): Effect.fn.Return<UndoChangeSetResult, Unanswered> {
  const loaded = yield* readChangeSetRecordEffect(docsRoot, id);
  if (!loaded.ok) return loaded;
  const record = loaded.changeset;
  const compoundPatchId = record.compoundPatchId;
  if (record.status !== "applied" || !compoundPatchId) {
    return { ok: false, status: 409, detail: "Change-set is not applied." };
  }
  const compound = getStoredPatch(compoundPatchId, docsRoot);
  if (!compound || compound.kind !== "compound") {
    return { ok: false, status: 404, detail: `No live compound patch found: ${compoundPatchId}` };
  }
  const proposalRefs = appliedProposalsByCompoundPatch.get(compoundPatchId) ??
    deriveAppliedProposalRefs(record, compound.patchIds);

  const undone = yield* attempt(() => undo_patch(docsRoot, compoundPatchId));
  const undonePatchIds = undone.ok
    ? (undone.kind === "compound" ? undone.undonePatchIds : [])
    : (undone.undonePatchIds ?? []);
  const proposalFailures: ChangeSetRollbackFailure[] = [];
  for (const patchId of undonePatchIds) {
    const ref = proposalRefs.find((candidate) => candidate.patchId === patchId);
    if (!ref) continue;
    // The undo moved the page back first, so its proposal is at the path before the move.
    const { result: reopened } = yield* atEntryPage(record, ref, (path) => reopenProposal(docsRoot, path, ref.proposalId));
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
  const written = yield* writeChangeSetRecordEffect(docsRoot, reopened);
  if (!written.ok) {
    return {
      ...written,
      undonePatchIds,
      ...(proposalFailures.length > 0 ? { proposalFailures } : {}),
    };
  }
  appliedProposalsByCompoundPatch.delete(compoundPatchId);
  const enriched = yield* enrichChangeSet(docsRoot, reopened);
  if (!enriched.ok) {
    return {
      ...enriched,
      undonePatchIds,
      ...(proposalFailures.length > 0 ? { proposalFailures } : {}),
    };
  }
  return { ok: true, changeset: enriched.changeset, undonePatchIds };
});

export async function undoChangeSet(
  docsRoot: string,
  id: string,
  _options: { sessionId?: string } = {},
): Promise<UndoChangeSetResult> {
  return runFacade(undoChangeSetEffect(docsRoot, id));
}

/** Undoes any patch. The patch of an applied change-set goes through undoChangeSet, so its record and proposals reopen too. */
export async function undoAppliedPatch(docsRoot: string, patchId: string, sessionId?: string): Promise<UndoPatchResult> {
  if (getStoredPatch(patchId, docsRoot)?.kind === "compound") {
    const listed = await listChangeSetRecords(docsRoot);
    const owner = listed.ok ? listed.changesets.find((item) => item.status === "applied" && item.compoundPatchId === patchId) : undefined;
    if (owner) {
      const undone = await undoChangeSet(docsRoot, owner.id);
      return undone.ok ? { ok: true, kind: "compound", undonePatchIds: undone.undonePatchIds } : undone;
    }
  }
  return undo_patch(docsRoot, patchId, sessionId);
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
