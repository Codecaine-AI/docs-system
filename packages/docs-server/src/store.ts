import { listDocHistory, restoreDocVersion, type ListDocHistoryResult, type RestoreDocVersionResult } from "./doc-history-ops";
import { manageFiles, restoreManagedFiles, listManagedAssets, type ManageFilesInput } from "./manage-files";
import { addStoreLockWait } from "./call-timing";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import type { AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";

import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { ACTION_REGISTRY, checkParams } from "@codecaine-ai/docs-model";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import type { SequenceDocument } from "@codecaine-ai/sequence/schema";
import { queryInboundTolerant, type BacklinkRow } from "@codecaine-ai/docs-index/backlinks";
import type { MoveDocResult } from "@codecaine-ai/docs-index/move-doc";
import { loadDocsRootExcludePolicy, resolveDocBundleJsonPath, setDocsRootExclude } from "@codecaine-ai/docs-index/paths";

import type { DocsTreeNode } from "./docs-tree";
import { treeIndex, type TreeSnapshot } from "./tree-index";
import {
  loadDocBundle,
  loadDocProjection,
  type DocBundleLoadError,
  type DocBundleLoadResult,
  type DocProjectionResult,
} from "./bundle";
import {
  addBundleAnnotation,
  addBundleAnnotationReply,
  applyDocOpsToBundle,
  PAGE_HASH_REQUIRED,
  pageHashRequired,
  attachAgentRunToAnnotation,
  getBundleAnnotations,
  resolveBundleAnnotation,
  setBundleAnnotationThread,
  type AddBundleAnnotationInput,
  type AddBundleAnnotationResult,
  type AddBundleAnnotationReplyInput,
  type AddBundleAnnotationReplyResult,
  type ApplyDocOpsResult,
  type AttachAgentRunInput,
  type AttachAgentRunResult,
  type BundleAnnotationsReadResult,
  type ResolveBundleAnnotationResult,
  type SetBundleAnnotationThreadInput,
  type SetBundleAnnotationThreadResult,
} from "./doc-ops";
import {
  acceptBundleProposal,
  getBundleProposals,
  rejectBundleProposal,
  stageBundleProposal,
  type AcceptBundleProposalInput,
  type AcceptBundleProposalResult,
  type GetBundleProposalsResult,
  type RejectBundleProposalInput,
  type RejectBundleProposalResult,
  type StageBundleProposalInput,
  type StageBundleProposalResult,
} from "./proposal-ops";
import {
  readDocAsset,
  uploadDocAsset,
  uploadDocVideoAsset,
  type ReadDocAssetResult,
  type UploadDocAssetInput,
  type UploadDocAssetResult,
} from "./assets";
import {
  createCanvasSidecar,
  deleteCanvasSidecar,
  loadCanvasSidecarByDocPath,
  saveCanvasSidecar,
  saveCanvasSidecarBySrc,
  type CanvasSidecarByDocPathError,
  type CanvasSidecarByDocPathLoadResult,
  type CreateCanvasSidecarInput,
  type CreateCanvasSidecarResult,
  type DeleteCanvasSidecarInput,
  type DeleteCanvasSidecarResult,
  type SaveCanvasSidecarBySrcInput,
  type SaveCanvasSidecarBySrcResult,
  type SaveCanvasSidecarInput,
  type SaveCanvasSidecarResult,
} from "./canvas-sidecar";
import {
  createSequenceSidecar,
  deleteSequenceSidecar,
  loadSequenceSidecarByDocPath,
  saveSequenceSidecar,
  type CreateSequenceSidecarInput,
  type CreateSequenceSidecarResult,
  type DeleteSequenceSidecarInput,
  type DeleteSequenceSidecarResult,
  type SaveSequenceSidecarInput,
  type SaveSequenceSidecarResult,
  type SequenceSidecarByDocPathError,
  type SequenceSidecarByDocPathLoadResult,
} from "./sequence-sidecar";
import {
  annotation_list,
  annotation_resolve,
  canvas_apply_patch,
  canvas_get,
  doc_get,
  sequence_apply_patch,
  sequence_get,
  undo_patch,
  type AnnotationListResult,
  type AnnotationResolveResult,
  type CanvasApplyPatchResult,
  type CanvasAgentPatchOperation,
  type CanvasGetResult,
  type DocGetResult,
  type SequenceAgentPatchOperation,
  type SequenceApplyPatchResult,
  type SequenceGetResult,
  type UndoPatchResult,
} from "./agent-tools";
import { canonicalDocsRoot, draftLockStore, type DraftLockInfo, type DraftLockStore } from "./draft-locks";
import {
  resolveCanvasSidecarRelativePath,
  resolveSequenceSidecarRelativePath,
} from "./confine";
import { withPathLock } from "./path-mutex";
import { renderSequenceSvgFile, sequenceProgram } from "./component-lints";
import {
  publishDocsChangeEvent,
  subscribeToDocsChangeEvents,
  type DocsAnnotationChange,
  type DocsChangeEvent,
} from "./docs-events";
import { getBacklinksDb } from "./backlinks-cache";
import { moveDocWithRewrites } from "./move-doc-with-rewrites";
import {
  acceptChangeSet,
  bindChangeSetPullRequest,
  createChangeSet,
  getChangeSet,
  listChangeSets,
  rejectChangeSet,
  undoChangeSet,
} from "./changesets/changeset-ops";
import { ensureChangeSetRecovery } from "./changesets/changeset-journal";
import type { DocChangeSetResolvedBy } from "./changesets/changesets-sidecar";

export { treeIndex, type TreeSnapshot } from "./tree-index";

/**
 * `createDocsStore(docsRoot)` — the docs framework's single mutation
 * authority for one docs tree, bound to an explicit `docsRoot` (no host-app
 * concepts: no projects, no databases). Hosts resolve whatever scoping they
 * have (a project row, a CLI `--root` flag) down to a docs root and share
 * ONE store per root, so every caller — UI routes, agent tool calls, the
 * standalone workbench — converges on the same per-path mutex, the same
 * draft-lock store, the same undo ledger, and the same change-event stream.
 *
 * The underlying primitives keep their state at module level (one process =
 * one authority), so two stores created for the same root behave as one;
 * caching stores per root is an ergonomic optimization, not a correctness
 * requirement. Draft locks are process-wide and keyed `kind:path` — hosts
 * serving multiple roots share one lock namespace (identical to the
 * pre-extraction behavior of the reference host).
 */
export interface DocsStore {
  /** Resolved absolute docs root this store is bound to. */
  readonly docsRoot: string;
  /** The shared draft-lock store (acquire/heartbeat/release/checkForMutation). */
  readonly locks: DraftLockStore;

  // -- reads ---------------------------------------------------------------
  /**
   * The docs tree: the in-memory snapshot when a host registered this root with `treeIndex.watch`, else one walk per call.
   * A read after a store mutation that moved, created or deleted a bundle or folder waits for the rebuild that mutation started.
   */
  tree(): Promise<DocsTreeNode[]>;
  /** The tree with its revision (sha256 hex of the serialized tree). `GET /api/tree` answers with the ETag `"<revision>"`. */
  treeSnapshot(): Promise<TreeSnapshot>;
  bundle(path: string): Promise<DocBundleLoadResult | DocBundleLoadError>;
  projection(path: string): Promise<DocProjectionResult | DocBundleLoadError>;
  annotations(path: string): Promise<BundleAnnotationsReadResult>;
  proposals(path: string): Promise<GetBundleProposalsResult>;
  changesets(path?: string): ReturnType<typeof listChangeSets>;
  changesetGet(id: string): ReturnType<typeof getChangeSet>;
  docGet(path: string): Promise<DocGetResult>;
  canvasGet(src: string): Promise<CanvasGetResult>;
  canvasByDocPath(
    docPath: string,
    src: string,
  ): Promise<CanvasSidecarByDocPathLoadResult | CanvasSidecarByDocPathError>;
  sequenceGet(src: string): Promise<SequenceGetResult>;
  sequenceByDocPath(
    docPath: string,
    src: string,
  ): Promise<SequenceSidecarByDocPathLoadResult | SequenceSidecarByDocPathError>;
  annotationList(path: string): Promise<AnnotationListResult>;
  readAsset(path: string): Promise<ReadDocAssetResult>;
  backlinks(target: string): Promise<BacklinkRow[]>;

  // -- writes --------------------------------------------------------------
  applyDocOps(
    path: string,
    ops: DocOp[],
    expectedHash?: string,
    sessionId?: string,
  ): Promise<ApplyDocOpsResult>;
  stageProposal(path: string, input: StageBundleProposalInput): Promise<StageBundleProposalResult>;
  acceptProposal(
    path: string,
    proposalId: string,
    input?: AcceptBundleProposalInput,
  ): Promise<AcceptBundleProposalResult>;
  rejectProposal(
    path: string,
    proposalId: string,
    input?: RejectBundleProposalInput,
  ): Promise<RejectBundleProposalResult>;
  changesetStage(input: Parameters<typeof createChangeSet>[1]): ReturnType<typeof createChangeSet>;
  changesetAccept(id: string, sessionId?: string, resolvedBy?: DocChangeSetResolvedBy): ReturnType<typeof acceptChangeSet>;
  changesetReject(id: string, sessionId?: string, resolvedBy?: DocChangeSetResolvedBy): ReturnType<typeof rejectChangeSet>;
  /** Binds an open change-set to its branch's pull request. */
  changesetBind(id: string, prUrl: string): ReturnType<typeof bindChangeSetPullRequest>;
  /** The versions of one page in its history, newest first. */
  history(path: string): Promise<ListDocHistoryResult>;
  /** Restores a page to one version's bytes, as a new version (writer `restore`). */
  historyRestore(path: string, hash: string, expectedHash?: string, sessionId?: string): Promise<RestoreDocVersionResult>;
  changesetUndo(id: string, sessionId?: string): ReturnType<typeof undoChangeSet>;
  forwardCanvasAction(
    path: string,
    op: Extract<DocOp, { type: "componentAction" }>,
    expectedDocHash?: string,
    expectedCanvasHash?: string,
    sessionId?: string,
  ): Promise<ForwardCanvasActionResult>;
  forwardSequenceAction(
    path: string,
    op: Extract<DocOp, { type: "componentAction" }>,
    expectedDocHash?: string,
    expectedSequenceHash?: string,
    sessionId?: string,
  ): Promise<ForwardSequenceActionResult>;
  addAnnotation(
    path: string,
    input: AddBundleAnnotationInput,
    sessionId?: string,
  ): Promise<AddBundleAnnotationResult>;
  addAnnotationReply(
    path: string,
    annotationId: string,
    input: AddBundleAnnotationReplyInput,
    sessionId?: string,
  ): Promise<AddBundleAnnotationReplyResult>;
  resolveAnnotation(
    path: string,
    annotationId: string,
    expectedHash?: string,
    sessionId?: string,
    response?: string,
  ): Promise<ResolveBundleAnnotationResult>;
  annotationResolve(
    path: string,
    annotationId: string,
    expectedHash: string | undefined,
    actor?: string,
    response?: string,
  ): Promise<AnnotationResolveResult>;
  setAnnotationThread(
    path: string,
    annotationId: string,
    input: SetBundleAnnotationThreadInput,
    sessionId?: string,
  ): Promise<SetBundleAnnotationThreadResult>;
  attachAgentRun(path: string, input: AttachAgentRunInput): Promise<AttachAgentRunResult>;
  uploadAsset(input: UploadDocAssetInput): Promise<UploadDocAssetResult>;
  uploadVideoAsset(input: UploadDocAssetInput): Promise<UploadDocAssetResult>;
  saveCanvasSidecar(input: SaveCanvasSidecarInput): Promise<SaveCanvasSidecarResult>;
  saveCanvasSidecarBySrc(input: SaveCanvasSidecarBySrcInput): Promise<SaveCanvasSidecarBySrcResult>;
  createCanvasSidecar(input: CreateCanvasSidecarInput): Promise<CreateCanvasSidecarResult>;
  deleteCanvasSidecar(input: DeleteCanvasSidecarInput): Promise<DeleteCanvasSidecarResult>;
  saveSequenceSidecar(input: SaveSequenceSidecarInput): Promise<SaveSequenceSidecarResult>;
  createSequenceSidecar(input: CreateSequenceSidecarInput): Promise<CreateSequenceSidecarResult>;
  deleteSequenceSidecar(input: DeleteSequenceSidecarInput): Promise<DeleteSequenceSidecarResult>;
  applyCanvasPatch(
    src: string,
    operations: CanvasAgentPatchOperation[],
    expectedHash?: string,
    actor?: string,
  ): Promise<CanvasApplyPatchResult>;
  applySequencePatch(
    src: string,
    operations: SequenceAgentPatchOperation[],
    expectedHash?: string,
    actor?: string,
  ): Promise<SequenceApplyPatchResult>;
  undoPatch(patchId: string): Promise<UndoPatchResult>;
  assets(path?: string): Promise<Record<string, any>>;
  restoreManagedFiles(id: string, preview?: boolean, expectedTreeHash?: string): Promise<Record<string, any>>;
  manageFiles(input: ManageFilesInput): Promise<Record<string, any>>;
  moveDoc(fromPath: string, toPath: string): Promise<MoveDocResult>;

  // -- change events ---------------------------------------------------------
  publishChange(event: DocsChangeEvent): void;
  subscribeChanges(listener: (event: DocsChangeEvent) => void): () => void;
}

// TODO(port:S-ALIAS) ForwardCanvasActionResult stays a TypeScript type: it uses the imported type InteractiveCanvasDocument.
export type ForwardCanvasActionResult =
  | {
      ok: true;
      canvas: InteractiveCanvasDocument;
      canvasHash: string;
      patchId: string;
      changedIds: string[];
      canvasRelPath: string;
    }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      held_by?: DraftLockInfo;
      issues?: unknown;
    };

// TODO(port:A-FN): forwardCanvasAction: it returns `withPathLock(docAbs, async (): Promise<Forwar...`, which may be a Promise
async function forwardCanvasAction(
  docsRoot: string,
  path: string,
  op: Extract<DocOp, { type: "componentAction" }>,
  expectedDocHash?: string,
  expectedCanvasHash?: string,
  sessionId?: string,
): Promise<ForwardCanvasActionResult> {
  const docAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!docAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }

  // TODO(port:A-CALLBACK): withPathLock callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  return withPathLock(docAbs, async (): Promise<ForwardCanvasActionResult> => {
    const loaded = await loadDocBundle(docsRoot, path);
    if ("error" in loaded) {
      return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
    }
    // A forwarded Canvas or Sequence action is a page write too: with CODECAINE_DOCS_REQUIRE_HASH=1 it needs the page hash.
    if (!expectedDocHash && pageHashRequired()) {
      return { ok: false, status: 428, detail: PAGE_HASH_REQUIRED, current_hash: loaded.docHash };
    }
    if (expectedDocHash && expectedDocHash !== loaded.docHash) {
      return {
        ok: false,
        status: 409,
        detail: "Doc bundle is stale; reload before applying ops.",
        current_hash: loaded.docHash,
        expected_hash: expectedDocHash,
      };
    }

    const action = ACTION_REGISTRY.get(op.action);
    if (!action || !("forward" in action) || action.forward.authority !== "canvas") {
      return {
        ok: false,
        status: 400,
        detail: `Action "${op.action}" is not forwarded to the canvas authority.`,
      };
    }

    const block = loaded.document.blocks[op.blockId];
    if (!block) {
      const message = `componentAction target "${op.blockId}" does not exist.`;
      return {
        ok: false,
        status: 400,
        detail: message,
        issues: [{ path: "$.op.blockId", message }],
      };
    }
    if (block.type !== "canvas") {
      const message = `componentAction "${op.action}" targets "canvas" blocks, but "${op.blockId}" is a "${block.type}".`;
      return {
        ok: false,
        status: 400,
        detail: message,
        issues: [{ path: "$.op.blockId", message }],
      };
    }

    const params = op.params ?? {};
    const issues = checkParams(action, params);
    if (issues.length > 0) {
      return {
        ok: false,
        status: 400,
        detail: "Canvas action params failed validation.",
        issues,
      };
    }

    const source = block.props.src ?? block.props.canvasId;
    if (!block.props.src && typeof block.props.canvasId === "string") {
      return {
        ok: false,
        status: 400,
        detail: "Central canvas references are not routable by this server yet; only sidecar canvases are supported.",
      };
    }
    if (typeof source !== "string" || source.length === 0) {
      return {
        ok: false,
        status: 400,
        detail: `Canvas block "${op.blockId}" is missing a resolvable canvasId or src.`,
      };
    }

    // Bundle docs have no markdown filename, but canvas sidecars use the same
    // doc-directory-relative confinement rules as GET /api/canvas-by-doc. A
    // synthetic filename supplies only that directory context to the shared
    // resolver; it is never read from disk.
    const docPath = loaded.bundlePath ? `${loaded.bundlePath}/doc.mdx` : "doc.mdx";
    // The lexical shape first, then the chokepoint's on-disk verdict (excluded,
    // or carried out of the root by a symbolic link): a refused sidecar answers
    // with the message the canvas write resolver has always given it.
    const lexicalCanvasRelPath = resolveCanvasSidecarRelativePath(docPath, source);
    const canvasRelPath = lexicalCanvasRelPath && resolveCanvasSidecarRelativePath(docPath, source, docsRoot);
    if (!canvasRelPath) {
      return {
        ok: false,
        status: 400,
        detail: lexicalCanvasRelPath
          ? `Invalid canvas sidecar path: ${lexicalCanvasRelPath}`
          : `Invalid canvas sidecar path for ${path}: ${source}`,
      };
    }

    const operation = {
      ...params,
      type: op.action.slice("canvas.".length),
    } as CanvasAgentPatchOperation;
    const applied = await canvas_apply_patch(
      docsRoot,
      canvasRelPath,
      [operation],
      expectedCanvasHash,
      sessionId,
    );
    if (!applied.ok) return applied;

    return {
      ok: true,
      canvas: applied.canvas,
      canvasHash: applied.hash,
      patchId: applied.patchId,
      changedIds: applied.changedIds,
      canvasRelPath,
    };
  });
}

// TODO(port:S-ALIAS) ForwardSequenceActionResult stays a TypeScript type: it uses the imported type SequenceDocument.
export type ForwardSequenceActionResult =
  | {
      ok: true;
      sequence: SequenceDocument;
      sequenceHash: string;
      patchId: string;
      changedIds: string[];
      sequenceRelPath: string;
      /** The saved sequence as program text. */
      program: string;
      /** The saved sequence rendered to SVG, or why the render failed. The edit is saved either way. */
      svg: { path: string } | { error: string };
    }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      held_by?: DraftLockInfo;
      issues?: unknown;
    };

// TODO(port:A-FN): forwardSequenceAction: it returns `withPathLock(docAbs, async (): Promise<Forwar...`, which may be a Promise
/**
 * Sequence counterpart of `forwardCanvasAction`: routes a doc-level
 * `componentAction` whose action forwards to the "sequence" authority onto the
 * referenced sidecar via `sequence_apply_patch`, under the doc bundle's path
 * lock with the doc-hash precondition checked first.
 */
async function forwardSequenceAction(
  docsRoot: string,
  path: string,
  op: Extract<DocOp, { type: "componentAction" }>,
  expectedDocHash?: string,
  expectedSequenceHash?: string,
  sessionId?: string,
): Promise<ForwardSequenceActionResult> {
  const docAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!docAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }

  // TODO(port:A-CALLBACK): withPathLock callback: convertible: no await or throw in try, no runner in reach, no returned Promise
  return withPathLock(docAbs, async (): Promise<ForwardSequenceActionResult> => {
    const loaded = await loadDocBundle(docsRoot, path);
    if ("error" in loaded) {
      return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
    }
    // A forwarded Canvas or Sequence action is a page write too: with CODECAINE_DOCS_REQUIRE_HASH=1 it needs the page hash.
    if (!expectedDocHash && pageHashRequired()) {
      return { ok: false, status: 428, detail: PAGE_HASH_REQUIRED, current_hash: loaded.docHash };
    }
    if (expectedDocHash && expectedDocHash !== loaded.docHash) {
      return {
        ok: false,
        status: 409,
        detail: "Doc bundle is stale; reload before applying ops.",
        current_hash: loaded.docHash,
        expected_hash: expectedDocHash,
      };
    }

    const action = ACTION_REGISTRY.get(op.action);
    if (!action || !("forward" in action) || action.forward.authority !== "sequence") {
      return {
        ok: false,
        status: 400,
        detail: `Action "${op.action}" is not forwarded to the sequence authority.`,
      };
    }

    const block = loaded.document.blocks[op.blockId];
    if (!block) {
      const message = `componentAction target "${op.blockId}" does not exist.`;
      return {
        ok: false,
        status: 400,
        detail: message,
        issues: [{ path: "$.op.blockId", message }],
      };
    }
    if (block.type !== "sequence") {
      const message = `componentAction "${op.action}" targets "sequence" blocks, but "${op.blockId}" is a "${block.type}".`;
      return {
        ok: false,
        status: 400,
        detail: message,
        issues: [{ path: "$.op.blockId", message }],
      };
    }

    const params = op.params ?? {};
    const issues = checkParams(action, params);
    if (issues.length > 0) {
      return {
        ok: false,
        status: 400,
        detail: "Sequence action params failed validation.",
        issues,
      };
    }

    const source = block.props.src ?? block.props.sequenceId;
    if (!block.props.src && typeof block.props.sequenceId === "string") {
      return {
        ok: false,
        status: 400,
        detail:
          "Central sequence references are not routable by this server yet; only sidecar sequences are supported.",
      };
    }
    if (typeof source !== "string" || source.length === 0) {
      return {
        ok: false,
        status: 400,
        detail: `Sequence block "${op.blockId}" is missing a resolvable sequenceId or src.`,
      };
    }

    // Same synthetic-filename trick as the canvas forward: bundle docs have
    // no markdown filename, so a synthetic `doc.mdx` supplies only the
    // directory context to the shared doc-relative resolver.
    const docPath = loaded.bundlePath ? `${loaded.bundlePath}/doc.mdx` : "doc.mdx";
    const lexicalSequenceRelPath = resolveSequenceSidecarRelativePath(docPath, source);
    const sequenceRelPath = lexicalSequenceRelPath && resolveSequenceSidecarRelativePath(docPath, source, docsRoot);
    if (!sequenceRelPath) {
      return {
        ok: false,
        status: 400,
        detail: lexicalSequenceRelPath
          ? `Invalid sequence sidecar path: ${lexicalSequenceRelPath}`
          : `Invalid sequence sidecar path for ${path}: ${source}`,
      };
    }

    const operation = {
      ...params,
      type: op.action.slice("sequence.".length),
    } as SequenceAgentPatchOperation;
    const applied = await sequence_apply_patch(
      docsRoot,
      sequenceRelPath,
      [operation],
      expectedSequenceHash,
      sessionId,
    );
    if (!applied.ok) return applied;

    const svg = await renderSequenceSvgFile(docsRoot, sequenceRelPath, applied.sequence)
      .then((path) => ({ path }), (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
    return {
      ok: true,
      program: sequenceProgram(applied.sequence),
      svg,
      sequence: applied.sequence,
      sequenceHash: applied.hash,
      patchId: applied.patchId,
      changedIds: applied.changedIds,
      sequenceRelPath,
    };
  });
}

/** Store reads that run outside the store-operation lock. Every other method keeps it. */
const UNLOCKED_READS: ReadonlySet<keyof DocsStore> = new Set<keyof DocsStore>([
  "tree", "treeSnapshot", "bundle", "projection", "annotations", "annotationList", "proposals", "changesets", "changesetGet",
  "docGet", "canvasGet", "canvasByDocPath", "sequenceGet", "sequenceByDocPath", "assets", "readAsset", "backlinks",
]);

/**
 * Every store honors its project's policy: the codecaine.docs.json `exclude`
 * globs of the project (or an enclosing `"docsRoot": "."` project) are read
 * from disk in any host, so the tree, watcher, backlinks, canvas listing and
 * every document, sidecar and asset resolver skip excluded paths. The policy
 * is validated here, so a host with a malformed codecaine.docs.json fails at
 * startup. `options.exclude` (the MCP service passes its discovered project's
 * globs) replaces the project's own on-disk globs for this root.
 */
export function createDocsStore(docsRoot: string, options: { exclude?: readonly string[] } = {}): DocsStore {
  const root = canonicalDocsRoot(docsRoot);
  if (options.exclude !== undefined) setDocsRootExclude(root, options.exclude);
  loadDocsRootExcludePolicy(root);
  // The docs server start: an apply journal a stopped process left behind is recovered (once per root per process).
  // Every store write waits for it below, so no write runs between a recovery's page restore and its proposal reopen.
  const recovery = ensureChangeSetRecovery(root);
  // Change events are channeled per resolved docs root, so every store (and
  // every host) bound to the same tree shares one event stream.
  const channel = root;
  // Annotation mutations name the annotation and its intent on the event,
  // so a request dispatcher can act on it without diffing the sidecar.
  const publishAnnotationChange = (
    path: string,
    annotations: AnnotationsDocument,
    annotationId: string,
    change: DocsAnnotationChange["change"],
    sessionId: string | undefined,
  ): void => {
    const annotation = annotations.annotations.find((item) => item.id === annotationId);
    if (!annotation) return;
    publishDocsChangeEvent(channel, {
      path,
      changedIds: [],
      patchId: `annotation-${randomUUID()}`,
      actor: sessionId ?? "anonymous",
      annotation: { id: annotation.id, intent: annotation.intent, change },
    });
  };

  // TODO(port:A-CALLBACK): backlinks: it returns `queryInboundTolerant(await getBacklinksDb(roo...`, which may be a Promise
  // TODO(port:A-CALLBACK): changesetStage: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): changesetAccept: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): changesetReject: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): changesetBind: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): historyRestore: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): changesetUndo: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): addAnnotation: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): addAnnotationReply: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): resolveAnnotation: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): annotationResolve: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): setAnnotationThread: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): undoPatch: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): restoreManagedFiles: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): manageFiles: convertible: no await or throw in try, no runner in reach, no returned Promise
  // TODO(port:A-CALLBACK): moveDoc: convertible: no await or throw in try, no runner in reach, no returned Promise
  const store: DocsStore = {
    docsRoot: root,
    locks: draftLockStore.forRoot(root),

    tree: () => treeIndex.tree(root),
    treeSnapshot: () => treeIndex.snapshot(root),
    bundle: (path) => loadDocBundle(root, path),
    projection: (path) => loadDocProjection(root, path),
    annotations: (path) => getBundleAnnotations(root, path),
    proposals: (path) => getBundleProposals(root, path),
    changesets: (path) => listChangeSets(root, path),
    changesetGet: (id) => getChangeSet(root, id),
    docGet: (path) => doc_get(root, path),
    canvasGet: (src) => canvas_get(root, src),
    canvasByDocPath: (docPath, src) => loadCanvasSidecarByDocPath(root, docPath, src),
    sequenceGet: (src) => sequence_get(root, src),
    sequenceByDocPath: (docPath, src) => loadSequenceSidecarByDocPath(root, docPath, src),
    annotationList: (path) => annotation_list(root, path),
    readAsset: (path) => readDocAsset(root, path),
    backlinks: async (target) => queryInboundTolerant(await getBacklinksDb(root), target),

    applyDocOps: (path, ops, expectedHash, sessionId) =>
      applyDocOpsToBundle(root, path, ops, expectedHash, sessionId),
    stageProposal: (path, input) => stageBundleProposal(root, path, input),
    acceptProposal: (path, proposalId, input) =>
      acceptBundleProposal(root, path, proposalId, input),
    rejectProposal: (path, proposalId, input) =>
      rejectBundleProposal(root, path, proposalId, input),
    changesetStage: async (input) => {
      const result = await createChangeSet(root, input);
      if (result.ok) {
        publishDocsChangeEvent(channel, {
          path: "",
          changedIds: [],
          patchId: `changeset-${result.changeset.id}`,
          actor: input.sessionId ?? "anonymous",
        });
      }
      return result;
    },
    changesetAccept: async (id, sessionId, resolvedBy) => {
      const result = await acceptChangeSet(root, id, {
        sessionId,
        resolvedBy,
        publishChange: (event: DocsChangeEvent) => publishDocsChangeEvent(channel, event),
      });
      // A tree op moved, created or deleted a bundle; a failed accept may have run one and rolled it back.
      const touchedTree = result.ok
        ? result.changeset.treeOps.length > 0
        : result.failedTreeOp !== undefined || result.results.some((step) => step.kind === "tree-op");
      if (touchedTree) treeIndex.invalidate(root);
      return result;
    },
    changesetReject: async (id, sessionId, resolvedBy) => {
      const result = await rejectChangeSet(root, id, { sessionId, resolvedBy });
      if (result.ok) {
        publishDocsChangeEvent(channel, {
          path: "",
          changedIds: [],
          patchId: `changeset-${id}`,
          actor: sessionId ?? result.changeset.sessionId ?? "anonymous",
        });
      }
      return result;
    },
    changesetBind: async (id, prUrl) => {
      const result = await bindChangeSetPullRequest(root, id, prUrl);
      if (result.ok) publishDocsChangeEvent(channel, { path: "", changedIds: [], patchId: `changeset-${id}`, actor: "anonymous" });
      return result;
    },
    history: (path) => listDocHistory(root, path),
    historyRestore: async (path, hash, expectedHash, sessionId) => {
      const result = await restoreDocVersion(root, path, hash, expectedHash, sessionId);
      if (result.ok) publishDocsChangeEvent(channel, { path: result.path, changedIds: [], patchId: `restore-${result.version.hash}`, actor: sessionId ?? "anonymous" });
      return result;
    },
    changesetUndo: async (id, sessionId) => {
      const result = await undoChangeSet(root, id, { sessionId });
      if (result.ok) {
        publishDocsChangeEvent(channel, {
          path: "",
          changedIds: [],
          patchId: `changeset-${id}`,
          actor: sessionId ?? result.changeset.sessionId ?? "anonymous",
        });
      }
      // The undo of a tree op moves a bundle back; a failed undo may have undone some patches before it stopped.
      const touchedTree = result.ok ? result.changeset.treeOps.length > 0 : (result.undonePatchIds?.length ?? 0) > 0;
      if (touchedTree) treeIndex.invalidate(root);
      return result;
    },
    forwardCanvasAction: (path, op, expectedDocHash, expectedCanvasHash, sessionId) =>
      forwardCanvasAction(root, path, op, expectedDocHash, expectedCanvasHash, sessionId),
    forwardSequenceAction: (path, op, expectedDocHash, expectedSequenceHash, sessionId) =>
      forwardSequenceAction(root, path, op, expectedDocHash, expectedSequenceHash, sessionId),
    addAnnotation: async (path, input, sessionId) => {
      const result = await addBundleAnnotation(root, path, input, sessionId);
      if (result.ok) publishAnnotationChange(path, result.annotations, result.annotation.id, "created", sessionId);
      return result;
    },
    addAnnotationReply: async (path, annotationId, input, sessionId) => {
      const result = await addBundleAnnotationReply(root, path, annotationId, input, sessionId);
      if (result.ok) publishAnnotationChange(path, result.annotations, annotationId, "replied", sessionId);
      return result;
    },
    resolveAnnotation: async (path, annotationId, expectedHash, sessionId, response) => {
      const result = await resolveBundleAnnotation(root, path, annotationId, expectedHash, sessionId, response);
      if (result.ok) publishAnnotationChange(path, result.annotations, annotationId, "resolved", sessionId);
      return result;
    },
    annotationResolve: async (path, annotationId, expectedHash, actor, response) => {
      const result = await annotation_resolve(root, path, annotationId, expectedHash, actor, response);
      if (result.ok) publishAnnotationChange(path, result.annotations, annotationId, "resolved", actor);
      return result;
    },
    setAnnotationThread: async (path, annotationId, input, sessionId) => {
      const result = await setBundleAnnotationThread(root, path, annotationId, input, sessionId);
      if (result.ok) publishAnnotationChange(path, result.annotations, annotationId, "thread", sessionId);
      return result;
    },
    attachAgentRun: (path, input) => attachAgentRunToAnnotation(root, path, input),
    uploadAsset: (input) => uploadDocAsset(root, input),
    uploadVideoAsset: (input) => uploadDocVideoAsset(root, input),
    saveCanvasSidecar: (input) => saveCanvasSidecar(root, input),
    saveCanvasSidecarBySrc: (input) => saveCanvasSidecarBySrc(root, input),
    createCanvasSidecar: (input) => createCanvasSidecar(root, input),
    deleteCanvasSidecar: (input) => deleteCanvasSidecar(root, input),
    saveSequenceSidecar: (input) => saveSequenceSidecar(root, input),
    createSequenceSidecar: (input) => createSequenceSidecar(root, input),
    deleteSequenceSidecar: (input) => deleteSequenceSidecar(root, input),
    applyCanvasPatch: (src, operations, expectedHash, actor) =>
      canvas_apply_patch(root, src, operations, expectedHash, actor),
    applySequencePatch: (src, operations, expectedHash, actor) =>
      sequence_apply_patch(root, src, operations, expectedHash, actor),
    undoPatch: async (patchId) => {
      const result = await undo_patch(root, patchId);
      // A tree patch moves a bundle back; a compound patch may hold one; a failed compound undo may have undone some members.
      const touchedTree = result.ok
        ? result.kind === "tree" || result.kind === "compound"
        : (result.undonePatchIds?.length ?? 0) > 0;
      if (touchedTree) treeIndex.invalidate(root);
      return result;
    },

    assets: (path) => listManagedAssets(root, path),
    restoreManagedFiles: async (id, preview, expectedTreeHash) => {
      const result = await restoreManagedFiles(root, id, preview, expectedTreeHash);
      if (result.ok && result.restored) {
        publishDocsChangeEvent(channel, { path: "", changedIds: [], patchId: id, actor: "undo" });
        treeIndex.invalidate(root);
      }
      return result;
    },
    manageFiles: async (input) => {
      const result = await manageFiles(root, input);
      if (result.ok && result.applied) {
        publishDocsChangeEvent(channel, { path: "", changedIds: [], patchId: result.tree_change_id, actor: "external-agent" });
        // A page move or delete changes the tree; an asset lives under assets/ and a title lives inside doc.json, which the tree never lists.
        if (input.kind === "page") treeIndex.invalidate(root);
      }
      return result;
    },
    moveDoc: async (fromPath, toPath) => {
      const result = await moveDocWithRewrites(root, fromPath, toPath);
      // Every refused move returns before the rename; an accepted one has moved the bundle folder.
      if (result.ok) treeIndex.invalidate(root);
      return result;
    },

    publishChange: (event) => publishDocsChangeEvent(channel, event),
    subscribeChanges: (listener) => subscribeToDocsChangeEvents(channel, listener),
  };
  // Store callers share one corpus authority during multi-file reorganizations.
  // Per-file locks still coordinate with lower-level internal editing primitives.
  // Reads skip the corpus lock, so a bundle read never waits for a tree walk.
  for (const key of Object.keys(store) as Array<keyof DocsStore>) {
    if (key === "publishChange" || key === "subscribeChanges" || typeof store[key] !== "function") continue;
    if (UNLOCKED_READS.has(key)) continue;
    const operation = store[key] as (...args: any[]) => Promise<any>;
    (store as any)[key] = (...args: any[]) => {
      // The tool call this runs in (if any) is charged the time from lock request to grant.
      const requested = performance.now();
      // The lock is requested at once (callers queue in call order); inside it, the write waits for recovery.
      // TODO(port:A-CALLBACK): withPathLock callback: it returns `operation(...args)`, which may be a Promise
      return withPathLock(join(root, ".changesets", ".store-operation-lock"), async () => {
        await recovery;
        addStoreLockWait(performance.now() - requested);
        return operation(...args);
      });
    };
  }
  return store;
}
