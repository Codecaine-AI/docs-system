/**
 * Typed action tools — the ONLY mutation authority for docs/canvas/annotations.
 * Host UI routes AND agent runtimes converge on these exact functions, so
 * every caller gets the same preconditions (content-hash check + draft-lock
 * check), the same per-path serialization (`withPathLock`), the same atomic
 * writes (the docs-root chokepoint's `atomicWrite`), and the same inverse-op bookkeeping (the
 * shared patch ledger) — there is no separate, duplicated "agent mutation
 * path".
 *
 * These are thin, named wrappers around the hardened `docsRoot`-scoped
 * functions in `doc-ops.ts`/`bundle.ts`, plus the canvas-patch tool that
 * gives canvas mutations the same lock/atomic-write/draft-lock/inverse
 * treatment the doc-ops path has.
 */
import { randomUUID } from "node:crypto";
import { join, resolve, sep } from "node:path";

import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { projectToMarkdown } from "@codecaine-ai/docs-model/project-markdown";
import {
  docsFs,
  isDocsPathRefusal,
  preflightDocsPaths,
  type DocsPreflightTarget,
} from "@codecaine-ai/docs-index/safe-path";
import type { AnnotationsDocument, DocAnnotation } from "@codecaine-ai/docs-model/annotations-schema";
import { sectionDescendantIds } from "@codecaine-ai/canvas/geometry";
import {
  validateInteractiveCanvasDocument,
  type InteractiveCanvasDocument,
} from "@codecaine-ai/canvas/schema";
import type { CanvasAgentPatchOperation } from "@codecaine-ai/canvas/actions";
import { applySequenceOperations } from "@codecaine-ai/sequence";
import {
  validateSequenceDocument,
  type SequenceDocument,
} from "@codecaine-ai/sequence/schema";
import type { SequenceAgentPatchOperation } from "@codecaine-ai/sequence/agent-schema";

import { Data, Effect } from "effect";

import { withPathLock } from "./path-mutex";
import { createContentHash } from "./content-hash";
import { FsError, runFsPromise, trySyncFs, tryFs } from "./fs-effect";
import { draftLockStore, type DraftLockInfo } from "./draft-locks";
import { loadDocBundle } from "./bundle";
import {
  resolveCanvasSidecarRootRelativePath,
  resolveCanvasSidecarRootRelativeWritePath,
  resolveSequenceSidecarRootRelativePath,
  resolveSequenceSidecarRootRelativeWritePath,
} from "./confine";
import {
  addBundleAnnotation,
  applyDocOpsToBundle,
  getBundleAnnotations,
  resolveBundleAnnotation,
  type ApplyDocOpsResult,
} from "./doc-ops";
import {
  getBundleProposals,
  stageBundleProposal,
  type GetBundleProposalsResult,
  type StageBundleProposalResult,
} from "./proposal-ops";
import type { CreateDocChangeSetInput } from "./changesets/changesets-sidecar";
import type {
  ChangeSetFailure,
  DocChangeSetView,
} from "./changesets/changeset-ops";
import type {
  MergeDocsChangeSetInput,
  MoveBlocksChangeSetInput,
  MoveBlocksChangeSetResult,
  SplitDocChangeSetInput,
} from "./changesets/move-blocks";
import {
  deleteStoredPatch,
  getStoredPatch,
  MAX_PATCHES_PER_ROOT,
  patchWasDropped,
  recordCanvasPatch,
  recordCompoundPatch,
  recordSidecarPatch,
  recordSequencePatch,
  recordTreePatch,
  restoreStoredPatch,
  type StoredPatch,
} from "./patch-ledger";
import { Schema } from "effect"

// Re-export the ledger surface so tool consumers only need this module.
export {
  deleteStoredPatch,
  getStoredPatch,
  MAX_PATCHES_PER_ROOT,
  patchWasDropped,
  recordCanvasPatch,
  recordCompoundPatch,
  recordDocPatch,
  recordSidecarPatch,
  recordSequencePatch,
  recordTreePatch,
  restoreStoredPatch,
  type StoredPatch,
} from "./patch-ledger";

// A canvas patch spells a clear as `null` (CanvasClearablePatch). Read each
// `null` back as an own `undefined`, as the canvas reducer does.
function clearsAsUndefined<Patch extends object>(patch: Patch): { [K in keyof Patch]: Exclude<Patch[K], null> } {
  return Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value === null ? undefined : value])) as { [K in keyof Patch]: Exclude<Patch[K], null> };
}

// ---------------------------------------------------------------------------
// doc_get
// ---------------------------------------------------------------------------

// Port note (S-ALIAS): DocGetResult stays a TypeScript type: it uses the imported type DocDocument.
export type DocGetResult =
  | { ok: true; doc: DocDocument; hash: string; markdown: string; bundlePath: string }
  | { ok: false; status: number; detail: string };

// Stays async: a read whose failures are already typed result values (status + detail).
/**
 * `doc_get(docPath)` — loads a doc bundle and its markdown projection. Pure
 * read, no lock needed.
 */
export async function doc_get(docsRoot: string, docPath: string): Promise<DocGetResult> {
  const loaded = await loadDocBundle(docsRoot, docPath);
  if ("error" in loaded) {
    return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
  }
  return {
    ok: true,
    doc: loaded.document,
    hash: loaded.docHash,
    markdown: projectToMarkdown(loaded.document),
    bundlePath: loaded.bundlePath,
  };
}

// ---------------------------------------------------------------------------
// doc_update_blocks
// ---------------------------------------------------------------------------

// Port note (S-ALIAS): DocUpdateBlocksResult stays a TypeScript type: it uses the imported type ApplyDocOpsResult.
export type DocUpdateBlocksResult = ApplyDocOpsResult;

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/**
 * `doc_update_blocks(docPath, ops[], expectedHash, actor)` — the ONLY way
 * any caller (UI editor save OR agent tool call) mutates a doc bundle. A
 * direct pass-through to `applyDocOpsToBundle`, which carries the full
 * mutation contract: validate -> hash precondition -> draft-lock
 * precondition -> apply -> atomic persist -> record inverse -> reindex.
 * `actor` is threaded as the draft-lock `sessionId` so an agent run is
 * blocked by a live foreign (human editor) lock exactly like any other
 * foreign session would be, and an editor's own in-progress session is
 * never blocked by its own lock.
 */
export async function doc_update_blocks(
  docsRoot: string,
  docPath: string,
  ops: DocOp[],
  expectedHash: string | undefined,
  actor?: string,
): Promise<DocUpdateBlocksResult> {
  return applyDocOpsToBundle(docsRoot, docPath, ops, expectedHash, actor);
}

// ---------------------------------------------------------------------------
// canvas_get
// ---------------------------------------------------------------------------

// Port note (S-ALIAS): CanvasGetResult stays a TypeScript type: it uses the imported type InteractiveCanvasDocument.
export type CanvasGetResult =
  | { ok: true; canvas: InteractiveCanvasDocument; hash: string; canvasRelPath: string }
  | { ok: false; status: number; detail: string };

// Port note (S-ALIAS): CanvasSidecarLoad stays a TypeScript type: it uses the imported type InteractiveCanvasDocument.
type CanvasSidecarLoad =
  | { ok: true; canvas: InteractiveCanvasDocument; raw: string; hash: string }
  | { ok: false; status: number; detail: string };

/** A sidecar load failed in a way the caller answers with a status: missing, not a file, bad JSON, bad schema, refused path. */
class SidecarLoadRefused extends Data.TaggedError("SidecarLoadRefused")<{
  readonly status: number;
  readonly detail: string;
  readonly issues?: Array<{ path: string; message: string }>;
}> {}

/**
 * Shared stat -> read -> parse step of a sidecar loader. `kind` names the sidecar in the
 * error text ("Canvas", "Sequence"). A refused path keeps its status; any other read failure is 404.
 */
const readSidecarJson = Effect.fn("agent-tools.readSidecarJson")(function* (
  docsRoot: string,
  abs: string,
  sidecarPath: string,
  kind: "Canvas" | "Sequence",
) {
  const raw = yield* Effect.gen(function* () {
    const fs = yield* trySyncFs(() => docsFs(docsRoot));
    const st = yield* tryFs(() => fs.stat(abs));
    if (!st.isFile()) {
      return yield* new SidecarLoadRefused({ status: 404, detail: `${kind} sidecar is not a file: ${sidecarPath}` });
    }
    return yield* tryFs(() => fs.readFile(abs, "utf8"));
  }).pipe(
    Effect.catchTag("FsError", ({ cause }) =>
      Effect.fail(
        isDocsPathRefusal(cause)
          ? new SidecarLoadRefused({ status: cause.status, detail: cause.message })
          : new SidecarLoadRefused({ status: 404, detail: `${kind} sidecar not found: ${sidecarPath}` }),
      ),
    ),
  );
  const parsed = yield* Effect.try({
    try: (): unknown => JSON.parse(raw),
    catch: () => new SidecarLoadRefused({ status: 422, detail: `${kind} sidecar is not valid JSON: ${sidecarPath}` }),
  });
  return { raw, parsed };
});

/** The refusal of a sidecar load as the loaders' result value. */
function refusalResult(refusal: SidecarLoadRefused): { ok: false; status: number; detail: string; issues?: Array<{ path: string; message: string }> } {
  return {
    ok: false,
    status: refusal.status,
    detail: refusal.detail,
    ...(refusal.issues !== undefined ? { issues: refusal.issues } : {}),
  };
}

/**
 * Shared stat -> read -> parse -> validate loader for a canvas sidecar's
 * ALREADY-RESOLVED absolute path. Both `canvas_get` and `canvas_apply_patch`
 * converge on this (apply calls it INSIDE its `withPathLock` section), so
 * both read paths share the stat/isFile guard, the identical error taxonomy
 * (404 missing / 422 bad JSON / 422 schema), and one content-hash
 * derivation. `canvasPath` is only used for error messages.
 */
const loadCanvasSidecarEffect = Effect.fn("agent-tools.loadCanvasSidecar")(function* (
  docsRoot: string,
  canvasAbs: string,
  canvasPath: string,
) {
  const { raw, parsed } = yield* readSidecarJson(docsRoot, canvasAbs, canvasPath, "Canvas");
  const validated = validateInteractiveCanvasDocument(parsed);
  if (!validated.ok) {
    return yield* new SidecarLoadRefused({
      status: 422,
      detail: `Canvas sidecar failed schema validation: ${validated.issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("; ")}`,
    });
  }
  return { canvas: validated.document, raw, hash: createContentHash(raw) };
});

/** The Promise facade of loadCanvasSidecarEffect: a refusal becomes the `ok: false` result. */
function loadCanvasSidecar(docsRoot: string, canvasAbs: string, canvasPath: string): Promise<CanvasSidecarLoad> {
  return runFsPromise(
    loadCanvasSidecarEffect(docsRoot, canvasAbs, canvasPath).pipe(
      Effect.map((loaded): CanvasSidecarLoad => ({ ok: true, ...loaded })),
      Effect.catchTag("SidecarLoadRefused", (refusal) => Effect.succeed<CanvasSidecarLoad>(refusalResult(refusal))),
    ),
  );
}

// Stays async: a read whose failures are already typed result values (status + detail).
/**
 * `canvas_get(canvasPath, view?)`. `canvasPath` is resolved root-relative
 * (via `resolveCanvasSidecarRootRelativePath`) rather than relative to a
 * specific referencing doc — a standalone tool call has no "current doc"
 * context to resolve against. `view` is accepted for forward-compatibility
 * with a future viewport-scoped subset projection but the full document is
 * returned; narrowing is left to the caller.
 */
export async function canvas_get(
  docsRoot: string,
  canvasPath: string,
  _view?: string,
): Promise<CanvasGetResult> {
  const canvasRelPath = resolveCanvasSidecarRootRelativePath(docsRoot, canvasPath);
  if (!canvasRelPath) {
    return { ok: false, status: 400, detail: `Invalid canvas sidecar path: ${canvasPath}` };
  }
  const canvasAbs = join(docsRoot, canvasRelPath);
  const loaded = await loadCanvasSidecar(docsRoot, canvasAbs, canvasPath);
  if (!loaded.ok) {
    return loaded;
  }
  return {
    ok: true,
    canvas: loaded.canvas,
    hash: loaded.hash,
    canvasRelPath,
  };
}

// ---------------------------------------------------------------------------
// canvas_apply_patch
// ---------------------------------------------------------------------------

// Wire-format patch operation vocabulary for `canvas_apply_patch` — reuses
// the canvas package's `CanvasAgentPatchOperation` union so the client-side
// canvas engine and the server-side tool speak the exact same operation
// shape — re-exported here so tool consumers only need to import from
// `agent-tools.ts`.
export type { CanvasAgentPatchOperation };

function applyCanvasPatchOperation(
  document: InteractiveCanvasDocument,
  operation: CanvasAgentPatchOperation,
): { document: InteractiveCanvasDocument; changedIds: string[] } {
  switch (operation.type) {
    case "addObject":
      return {
        document: { ...document, objects: [...document.objects, operation.object] },
        changedIds: [operation.object.id],
      };
    case "updateObject": {
      let changed = false;
      const objects = document.objects.map((object) => {
        if (object.id !== operation.objectId) return object;
        changed = true;
        // Mirror the client reducer's `canvas.updateObject` semantics:
        // `style` is DEEP-merged so a partial style patch (e.g.
        // `{style: {fill}}`) augments the object's existing style instead
        // of replacing it wholesale and dropping stroke/shape/etc.
        const style = operation.patch.style
          ? { ...object.style, ...operation.patch.style }
          : object.style;
        const { style: _patchStyle, ...patch } = clearsAsUndefined(operation.patch);
        return {
          ...object,
          ...patch,
          id: object.id,
          ...(style !== undefined ? { style } : {}),
        };
      });
      return { document: { ...document, objects }, changedIds: changed ? [operation.objectId] : [] };
    }
    case "removeObject": {
      const existing = document.objects.find((object) => object.id === operation.objectId);
      if (!existing) return { document, changedIds: [] };
      // Mirror the canvas package's agent-patch semantics: removing a section
      // removes its recorded descendants, connections touching any removed
      // object cascade away, and annotations pointing at removed objects or
      // cascaded connections are dropped.
      const idSet = new Set([operation.objectId]);
      if (existing.type === "section") {
        for (const descendantId of sectionDescendantIds(document, operation.objectId)) {
          idSet.add(descendantId);
        }
      }
      const removedConnectionIds = new Set(
        document.connections
          .filter(
            (connection) =>
              idSet.has(connection.from.objectId) || idSet.has(connection.to.objectId),
          )
          .map((connection) => connection.id),
      );
      return {
        document: {
          ...document,
          objects: document.objects.filter((object) => !idSet.has(object.id)),
          connections: document.connections.filter(
            (connection) => !removedConnectionIds.has(connection.id),
          ),
          ...(document.annotations
            ? {
                annotations: document.annotations.filter((annotation) => {
                  if (annotation.target.kind === "object") return !idSet.has(annotation.target.objectId);
                  if (annotation.target.kind === "connection") {
                    return !removedConnectionIds.has(annotation.target.connectionId);
                  }
                  return true;
                }),
              }
            : {}),
        },
        changedIds: [...idSet, ...removedConnectionIds],
      };
    }
    case "addConnection":
      return {
        document: { ...document, connections: [...document.connections, operation.connection] },
        changedIds: [operation.connection.id],
      };
    case "updateConnection": {
      let changed = false;
      const connections = document.connections.map((connection) => {
        if (connection.id !== operation.connectionId) return connection;
        changed = true;
        return { ...connection, ...clearsAsUndefined(operation.patch), id: connection.id };
      });
      return {
        document: { ...document, connections },
        changedIds: changed ? [operation.connectionId] : [],
      };
    }
    case "removeConnection": {
      if (!document.connections.some((connection) => connection.id === operation.connectionId)) {
        return { document, changedIds: [] };
      }
      return {
        document: {
          ...document,
          connections: document.connections.filter(
            (connection) => connection.id !== operation.connectionId,
          ),
          ...(document.annotations
            ? {
                annotations: document.annotations.filter(
                  (annotation) =>
                    !(
                      annotation.target.kind === "connection" &&
                      annotation.target.connectionId === operation.connectionId
                    ),
                ),
              }
            : {}),
        },
        changedIds: [operation.connectionId],
      };
    }
    case "updateTitle": {
      // Same rule as the canvas package's agent path: trim, and treat an
      // empty or unchanged title as nothing to do.
      const title = operation.title.trim();
      if (!title || document.title === title) return { document, changedIds: [] };
      return { document: { ...document, title }, changedIds: [] };
    }
    case "updateDescription": {
      const description = operation.description.trim() ? operation.description : undefined;
      if (document.description === description) return { document, changedIds: [] };
      const { description: _previous, ...rest } = document;
      return { document: description === undefined ? rest : { ...rest, description }, changedIds: [] };
    }
    case "addAnnotation":
      return {
        document: {
          ...document,
          annotations: [...(document.annotations ?? []), operation.annotation],
        },
        changedIds: [operation.annotation.id],
      };
    case "appendAnnotationReply": {
      const annotations = document.annotations ?? [];
      const existing = annotations.find((annotation) => annotation.id === operation.annotationId);
      if (!existing || existing.replies.some((reply) => reply.id === operation.reply.id)) {
        return { document, changedIds: [] };
      }
      return {
        document: {
          ...document,
          annotations: annotations.map((annotation) =>
            annotation.id === operation.annotationId
              ? { ...annotation, replies: [...annotation.replies, operation.reply] }
              : annotation,
          ),
        },
        changedIds: [operation.annotationId],
      };
    }
    case "setAnnotationStatus": {
      const annotations = document.annotations ?? [];
      const existing = annotations.find((annotation) => annotation.id === operation.annotationId);
      if (!existing || existing.status === operation.status) return { document, changedIds: [] };
      return {
        document: {
          ...document,
          annotations: annotations.map((annotation) =>
            annotation.id === operation.annotationId
              ? { ...annotation, status: operation.status }
              : annotation,
          ),
        },
        changedIds: [operation.annotationId],
      };
    }
    default: {
      const _exhaustive: never = operation;
      return { document, changedIds: [] };
    }
  }
}

// Port note (S-ALIAS): CanvasApplyPatchResult stays a TypeScript type: it uses the imported type InteractiveCanvasDocument.
export type CanvasApplyPatchResult =
  | { ok: true; canvas: InteractiveCanvasDocument; hash: string; patchId: string; changedIds: string[] }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      held_by?: DraftLockInfo;
      issues?: unknown;
    };

// Stays async: runs under the Promise path mutex; its failures are typed result values.
/**
 * `canvas_apply_patch(canvasPath, actions[], expectedHash, actor)` — the
 * canvas-side counterpart to `doc_update_blocks`, carrying the SAME mutation
 * contract: validate -> hash precondition -> draft-lock precondition ->
 * apply -> atomic persist -> store inverse (full prior snapshot, see
 * `StoredPatch`) -> return. Entire read-check-write sequence runs inside
 * `withPathLock` keyed on the resolved absolute sidecar path, exactly
 * mirroring `applyDocOpsToBundle`'s lost-update fix.
 */
export async function canvas_apply_patch(
  docsRoot: string,
  canvasPath: string,
  operations: CanvasAgentPatchOperation[],
  expectedHash: string | undefined,
  actor?: string,
): Promise<CanvasApplyPatchResult> {
  const canvasRelPath = await resolveCanvasSidecarRootRelativeWritePath(docsRoot, canvasPath);
  if (!canvasRelPath) {
    return { ok: false, status: 400, detail: `Invalid canvas sidecar path: ${canvasPath}` };
  }
  const canvasAbs = join(docsRoot, canvasRelPath);

  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(canvasAbs, async (): Promise<CanvasApplyPatchResult> => {
    const loaded = await loadCanvasSidecar(docsRoot, canvasAbs, canvasPath);
    if (!loaded.ok) {
      return loaded;
    }
    const currentHash = loaded.hash;
    if (expectedHash && expectedHash !== currentHash) {
      return {
        ok: false,
        status: 409,
        detail: "Canvas sidecar is stale; reload before applying a patch.",
        current_hash: currentHash,
        expected_hash: expectedHash,
      };
    }

    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "canvas", path: canvasRelPath }, actor);
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }

    let nextDocument = loaded.canvas;
    const priorSnapshot = loaded.canvas;
    const changedIds: string[] = [];
    for (const operation of operations) {
      const applied = applyCanvasPatchOperation(nextDocument, operation);
      nextDocument = applied.document;
      changedIds.push(...applied.changedIds);
    }

    const revalidated = validateInteractiveCanvasDocument(nextDocument);
    if (!revalidated.ok) {
      return {
        ok: false,
        status: 400,
        detail: "Canvas patch produced an invalid document",
        issues: revalidated.issues,
      };
    }

    const content = `${JSON.stringify(revalidated.document, null, 2)}\n`;
    await docsFs(docsRoot).atomicWrite(canvasAbs, content);
    const hash = createContentHash(content);
    const patchId = randomUUID();
    recordCanvasPatch(patchId, canvasRelPath, priorSnapshot, hash, docsRoot);

    return {
      ok: true,
      canvas: revalidated.document,
      hash,
      patchId,
      changedIds: [...new Set(changedIds)],
    };
  });
}

// ---------------------------------------------------------------------------
// sequence_get
// ---------------------------------------------------------------------------

// Port note (S-ALIAS): SequenceGetResult stays a TypeScript type: it uses the imported type SequenceDocument.
/** issues: the schema diagnostics when the sidecar failed validation. */
export type SequenceGetResult =
  | { ok: true; sequence: SequenceDocument; hash: string; sequenceRelPath: string }
  | { ok: false; status: number; detail: string; issues?: Array<{ path: string; message: string }> };

// Port note (S-ALIAS): SequenceSidecarLoad stays a TypeScript type: it uses the imported type SequenceDocument.
type SequenceSidecarLoad =
  | { ok: true; sequence: SequenceDocument; raw: string; hash: string }
  | { ok: false; status: number; detail: string; issues?: Array<{ path: string; message: string }> };

/**
 * Shared stat -> read -> parse -> validate loader for a sequence sidecar's
 * ALREADY-RESOLVED absolute path — the sequence counterpart of
 * `loadCanvasSidecar`, with the identical error taxonomy (404 missing / 422
 * bad JSON / 422 schema).
 */
const loadSequenceSidecarEffect = Effect.fn("agent-tools.loadSequenceSidecar")(function* (
  docsRoot: string,
  sequenceAbs: string,
  sequencePath: string,
) {
  const { raw, parsed } = yield* readSidecarJson(docsRoot, sequenceAbs, sequencePath, "Sequence");
  const validated = validateSequenceDocument(parsed);
  if (!validated.ok) {
    return yield* new SidecarLoadRefused({
      status: 422,
      detail: `Sequence sidecar failed schema validation: ${validated.errors.join("; ")}`,
      issues: validated.errors.map((message) => ({ path: "$", message })),
    });
  }
  return { sequence: parsed as SequenceDocument, raw, hash: createContentHash(raw) };
});

/** The Promise facade of loadSequenceSidecarEffect: a refusal becomes the `ok: false` result. */
function loadSequenceSidecar(
  docsRoot: string,
  sequenceAbs: string,
  sequencePath: string,
): Promise<SequenceSidecarLoad> {
  return runFsPromise(
    loadSequenceSidecarEffect(docsRoot, sequenceAbs, sequencePath).pipe(
      Effect.map((loaded): SequenceSidecarLoad => ({ ok: true, ...loaded })),
      Effect.catchTag("SidecarLoadRefused", (refusal) => Effect.succeed<SequenceSidecarLoad>(refusalResult(refusal))),
    ),
  );
}

// Stays async: a read whose failures are already typed result values (status + detail).
/** `sequence_get(sequencePath)` — root-relative sequence sidecar read, mirrors `canvas_get`. */
export async function sequence_get(
  docsRoot: string,
  sequencePath: string,
): Promise<SequenceGetResult> {
  const sequenceRelPath = resolveSequenceSidecarRootRelativePath(docsRoot, sequencePath);
  if (!sequenceRelPath) {
    return { ok: false, status: 400, detail: `Invalid sequence sidecar path: ${sequencePath}` };
  }
  const sequenceAbs = join(docsRoot, sequenceRelPath);
  const loaded = await loadSequenceSidecar(docsRoot, sequenceAbs, sequencePath);
  if (!loaded.ok) {
    return loaded;
  }
  return {
    ok: true,
    sequence: loaded.sequence,
    hash: loaded.hash,
    sequenceRelPath,
  };
}

// ---------------------------------------------------------------------------
// sequence_apply_patch
// ---------------------------------------------------------------------------

// Wire-format operation vocabulary — reuses the sequence package's
// `SequenceAgentPatchOperation` union, re-exported here so tool consumers
// only need to import from `agent-tools.ts`.
export type { SequenceAgentPatchOperation };

// Port note (S-ALIAS): SequenceApplyPatchResult stays a TypeScript type: it uses the imported type SequenceDocument.
export type SequenceApplyPatchResult =
  | {
      ok: true;
      sequence: SequenceDocument;
      hash: string;
      patchId: string;
      changedIds: string[];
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

// Stays async: runs under the Promise path mutex; its failures are typed result values.
/**
 * `sequence_apply_patch(sequencePath, operations[], expectedHash, actor)` —
 * the sequence-side counterpart to `canvas_apply_patch`, carrying the SAME
 * mutation contract: validate -> hash precondition -> draft-lock
 * precondition -> apply (`applySequenceOperations`) -> atomic persist ->
 * store inverse (full prior snapshot) -> return. Entire read-check-write
 * sequence runs inside `withPathLock` keyed on the resolved absolute sidecar
 * path.
 *
 * `changedIds` is always empty: sequence operations are whole-document
 * (setProgram/setStyle/setTitle), so there is no per-object change set the
 * way canvas patches have.
 */
export async function sequence_apply_patch(
  docsRoot: string,
  sequencePath: string,
  operations: SequenceAgentPatchOperation[],
  expectedHash: string | undefined,
  actor?: string,
): Promise<SequenceApplyPatchResult> {
  const sequenceRelPath = await resolveSequenceSidecarRootRelativeWritePath(docsRoot, sequencePath);
  if (!sequenceRelPath) {
    return { ok: false, status: 400, detail: `Invalid sequence sidecar path: ${sequencePath}` };
  }
  const sequenceAbs = join(docsRoot, sequenceRelPath);

  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(sequenceAbs, async (): Promise<SequenceApplyPatchResult> => {
    const loaded = await loadSequenceSidecar(docsRoot, sequenceAbs, sequencePath);
    if (!loaded.ok) {
      return loaded;
    }
    const currentHash = loaded.hash;
    if (expectedHash && expectedHash !== currentHash) {
      return {
        ok: false,
        status: 409,
        detail: "Sequence sidecar is stale; reload before applying a patch.",
        current_hash: currentHash,
        expected_hash: expectedHash,
      };
    }

    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation(
      { kind: "sequence", path: sequenceRelPath },
      actor,
    );
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }

    const priorSnapshot = loaded.sequence;
    const applied = applySequenceOperations(loaded.sequence, operations);
    if (!applied.ok) {
      return {
        ok: false,
        status: 400,
        detail: "Sequence patch failed to apply.",
        issues: applied.errors.map((message) => ({ path: "$.params", message })),
      };
    }

    const revalidated = validateSequenceDocument(applied.document);
    if (!revalidated.ok) {
      return {
        ok: false,
        status: 400,
        detail: "Sequence patch produced an invalid document",
        issues: revalidated.errors.map((message) => ({ path: "$", message })),
      };
    }

    const content = `${JSON.stringify(applied.document, null, 2)}\n`;
    await docsFs(docsRoot).atomicWrite(sequenceAbs, content);
    const hash = createContentHash(content);
    const patchId = randomUUID();
    recordSequencePatch(patchId, sequenceRelPath, priorSnapshot, hash, docsRoot);

    return {
      ok: true,
      sequence: applied.document,
      hash,
      patchId,
      changedIds: [],
    };
  });
}

// ---------------------------------------------------------------------------
// undo_patch
// ---------------------------------------------------------------------------

// Port note (S-ALIAS): UndoPatchResult stays a TypeScript type: it uses the imported type DocDocument.
export type UndoPatchResult =
  | { ok: true; kind: "doc"; doc: DocDocument; hash: string }
  | { ok: true; kind: "canvas"; canvas: InteractiveCanvasDocument; hash: string }
  | { ok: true; kind: "sequence"; sequence: SequenceDocument; hash: string }
  | { ok: true; kind: "tree" }
  | { ok: true; kind: "sidecars" }
  | { ok: true; kind: "compound"; undonePatchIds: string[] }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      failedPatchId?: string;
      undonePatchIds?: string[];
    };

/**
 * `undo_patch(patchId)` — undo FAILS LOUDLY rather than force-applying.
 * Replays a previously-recorded patch's inverse through the SAME mutation
 * boundary the original apply used:
 *
 * - doc patches: the stored `inverse: DocOp[]` is replayed via
 *   `applyDocOpsToBundle`, passing `hashAfterApply` as `expectedHash` — so if
 *   the doc changed since the patch was applied, the precondition check
 *   inside `applyDocOpsToBundle` itself returns 409 and the write never
 *   happens.
 * - canvas patches: the stored `priorSnapshot` is written back as a whole
 *   -document replace, but ONLY after verifying the current on-disk hash
 *   still equals `hashAfterApply`. Runs inside `withPathLock` for the same
 *   lost-update protection every other canvas write gets.
 * - compound patches: every member is resolved and taken out of the ledger
 *   before the first change, so a missing member fails the undo with no file
 *   touched and the inverses the undo records cannot drop a member still to
 *   undo. Members are then undone newest-first. Successfully
 *   undone members remain consumed if a later member fails, while the
 *   compound entry remains available as the record of that partial result.
 *
 * On success, the patch is removed from the ledger (a patch can only be
 * undone once — undoing consumes it).
 */
/**
 * Every filesystem target an undo would change, compound members included:
 * a doc's doc.json, a Canvas or Sequence sidecar, each sidecar file (unlink
 * when its recorded prior state is absent), and the ends of a tree inverse.
 */
function undoTargets(docsRoot: string, stored: StoredPatch, seen = new Set<string>()): DocsPreflightTarget[] {
  type SidecarFile = Extract<StoredPatch, { kind: "sidecars" }>["files"][number];
  switch (stored.kind) {
    case "doc":
      return [{ path: stored.filePath ?? (stored.path === "" ? "doc.json" : `${stored.path}/doc.json`), intent: "write" }];
    case "canvas":
    case "sequence":
      return [{ path: stored.path, intent: "write" }];
    case "sidecars":
      return stored.files.map((file: SidecarFile): DocsPreflightTarget => ({
        path: file.path,
        intent: file.beforeContent === null ? "remove" : "write",
      }));
    case "tree": {
      const inverse = stored.inverse;
      if (inverse.kind === "move-doc") {
        return [
          { path: inverse.from, intent: "rename-from" },
          { path: inverse.to, intent: "rename-to" },
        ];
      }
      if (inverse.kind === "restore-doc") return [{ path: inverse.docPath, intent: "rename-to" }];
      return [
        { path: `${inverse.docPath}/doc.json`, intent: "remove" },
        { path: inverse.docPath, intent: "remove" },
      ];
    }
    case "compound": {
      const targets: DocsPreflightTarget[] = [];
      for (const memberId of stored.patchIds) {
        if (seen.has(memberId)) continue;
        seen.add(memberId);
        const member = getStoredPatch(memberId, docsRoot);
        if (member) targets.push(...undoTargets(docsRoot, member, seen));
      }
      return targets;
    }
  }
  return [];
}

/** The ledger keeps a bounded history: a dropped patch is told apart from one never recorded. */
function missingPatchDetail(patchId: string): string {
  return patchWasDropped(patchId)
    ? `Patch ${patchId} is no longer in the ledger: it keeps the newest ${MAX_PATCHES_PER_ROOT} patches per docs root.`
    : `No undoable patch found for id: ${patchId}`;
}

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
export async function undo_patch(docsRoot: string, patchId: string): Promise<UndoPatchResult> {
  const stored = getStoredPatch(patchId, docsRoot);
  if (!stored) return { ok: false, status: 404, detail: missingPatchDetail(patchId) };
  return undoStoredPatch(docsRoot, patchId, stored);
}

// Stays async: runs under the Promise path mutex; its failures are typed result values.
async function undoStoredPatch(docsRoot: string, patchId: string, stored: StoredPatch): Promise<UndoPatchResult> {

  // Every target the undo would write, unlink or rename (compound members
  // included) goes through the docs-root chokepoint before the first change:
  // a target the project excludes now, or that a symbolic link now carries
  // into an excluded folder or out of the docs root, is never touched, however
  // well its recorded hash matches. The patch stays in the ledger.
  const preflight = preflightDocsPaths(docsRoot, undoTargets(docsRoot, stored));
  if (!preflight.ok) {
    return { ok: false, status: preflight.status, detail: `Cannot undo: ${preflight.detail}` };
  }

  if (stored.kind === "compound") {
    const members = [...stored.patchIds].reverse().map((id) => ({ id, patch: getStoredPatch(id, docsRoot) }));
    const missing = members.find((member) => !member.patch);
    if (missing) {
      return {
        ok: false,
        status: 404,
        detail: `Cannot undo compound patch ${patchId}: member ${missing.id} failed: ${missingPatchDetail(missing.id)}`,
        failedPatchId: missing.id,
        undonePatchIds: [],
      };
    }
    deleteStoredPatch(patchId, docsRoot);
    for (const member of members) deleteStoredPatch(member.id, docsRoot);
    // The compound goes back first with only the ids of the members not undone, then those members,
    // so each member re-enters as part of a live compound's unit and the cap never drops one of them
    // while the rest are still on their way back. A retry then undoes the rest.
    const putBack = (from: number) => {
      const remaining = members.slice(from).reverse();
      restoreStoredPatch(patchId, { ...stored, patchIds: remaining.map((member) => member.id) });
      for (const member of remaining) restoreStoredPatch(member.id, member.patch!);
    };
    // One runner for the whole member loop.
    return runFsPromise<UndoPatchResult, never>(
      Effect.gen(function* () {
        const undonePatchIds: string[] = [];
        for (const [index, member] of members.entries()) {
          // A failed member undo puts the rest back, then rejects with the same error as before.
          const result = yield* tryFs(() => undoStoredPatch(docsRoot, member.id, member.patch!)).pipe(
            Effect.onError(() => Effect.sync(() => putBack(index))),
          );
          if (!result.ok) {
            putBack(index);
            return {
              ok: false,
              status: result.status,
              detail: `Cannot undo compound patch ${patchId}: member ${member.id} failed: ${result.detail}`,
              ...(result.current_hash !== undefined ? { current_hash: result.current_hash } : {}),
              failedPatchId: member.id,
              undonePatchIds,
            };
          }
          undonePatchIds.push(member.id);
        }
        return { ok: true, kind: "compound", undonePatchIds };
      }),
    );
  }

  if (stored.kind === "doc") {
    const result = await applyDocOpsToBundle(
      docsRoot,
      stored.filePath ?? (stored.path === "" ? "doc.json" : stored.path),
      stored.inverse,
      stored.hashAfterApply,
      undefined,
      { validateProps: false, normalize: false },
    );
    if (!result.ok) {
      return {
        ok: false,
        status: result.status,
        detail:
          result.status === 409
            ? "Cannot undo: the document changed since this patch was applied."
            : result.detail,
        ...(result.current_hash !== undefined ? { current_hash: result.current_hash } : {}),
      };
    }
    deleteStoredPatch(patchId, docsRoot);
    return { ok: true, kind: "doc", doc: result.doc, hash: result.hash };
  }

  if (stored.kind === "tree") {
    const { replayTreeOpInverse } = await import("./changesets/tree-ops");
    const replayed = await replayTreeOpInverse(docsRoot, stored.inverse);
    if (!replayed.ok || replayed.failures?.length) {
      return {
        ok: false,
        status: replayed.ok ? 409 : replayed.status,
        detail: replayed.ok
          ? "Cannot undo: the tree operation inverse left unresolved link rewrites."
          : replayed.detail,
      };
    }
    deleteStoredPatch(patchId, docsRoot);
    return { ok: true, kind: "tree" };
  }

  if (stored.kind === "sidecars") {
    const root = resolve(docsRoot);
    const files = [...stored.files].sort((left, right) => left.path.localeCompare(right.path));
    const resolvedFiles = files.map((file) => {
      const abs = resolve(root, file.path);
      return abs.startsWith(`${root}${sep}`) ? { ...file, abs } : null;
    });
    if (resolvedFiles.some((file) => file === null)) {
      return { ok: false, status: 400, detail: "Cannot undo: invalid sidecar snapshot path." };
    }
    const locked = resolvedFiles as Array<(typeof files)[number] & { abs: string }>;
    // Stays async: takes the sidecar path locks one by one through the Promise path mutex.
    const acquire = async (index: number): Promise<UndoPatchResult> => {
      const next = locked[index];
      if (next !== undefined) {
        return withPathLock(next.abs, () => acquire(index + 1));
      }
      const fs = docsFs(docsRoot);
      // Re-checked inside the locks, before the first read or change.
      const recheck = fs.preflight(
        locked.map((file): DocsPreflightTarget => ({ path: file.abs, intent: file.beforeContent === null ? "remove" : "write" })),
      );
      if (!recheck.ok) {
        return { ok: false, status: recheck.status, detail: `Cannot undo: ${recheck.detail}` };
      }

      for (const file of locked) {
        let current: string | null;
        try {
          current = await fs.readFile(file.abs, "utf8");
        } catch (error) {
          if (isDocsPathRefusal(error)) return { ok: false, status: error.status, detail: `Cannot undo: ${error.message}` };
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            return { ok: false, status: 500, detail: `Cannot read sidecar: ${file.path}` };
          }
          current = null;
        }
        const currentHash = current === null ? null : createContentHash(current);
        if (currentHash !== file.hashAfterApply) {
          return {
            ok: false,
            status: 409,
            detail: `Cannot undo: sidecar changed since this patch was applied: ${file.path}`,
            ...(currentHash !== null ? { current_hash: currentHash } : {}),
          };
        }
      }

      for (const file of locked) {
        if (file.beforeContent === null) {
          // A file that is already gone is the undo's end state; any other failure rejects as before.
          await runFsPromise(
            tryFs(() => fs.unlink(file.abs)).pipe(
              Effect.catchIf(
                (error: FsError) => (error.cause as NodeJS.ErrnoException | null)?.code === "ENOENT",
                () => Effect.void,
              ),
            ),
          );
        } else {
          await fs.atomicWrite(file.abs, file.beforeContent);
        }
      }
      deleteStoredPatch(patchId, docsRoot);
      return { ok: true, kind: "sidecars" };
    };
    return acquire(0);
  }

  if (stored.kind === "sequence") {
    const sequenceAbs = join(docsRoot, stored.path);
    // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
    return withPathLock(sequenceAbs, async (): Promise<UndoPatchResult> => {
      const fs = docsFs(docsRoot);
      // Re-checked inside the lock, before the read and the write.
      const recheck = fs.check(sequenceAbs, "write");
      if (!recheck.ok) return { ok: false, status: recheck.status, detail: `Cannot undo: ${recheck.detail}` };
      let raw: string;
      try {
        raw = await fs.readFile(sequenceAbs, "utf8");
      } catch (error) {
        if (isDocsPathRefusal(error)) return { ok: false, status: error.status, detail: `Cannot undo: ${error.message}` };
        return { ok: false, status: 404, detail: `Sequence sidecar not found: ${stored.path}` };
      }
      const currentHash = createContentHash(raw);
      if (currentHash !== stored.hashAfterApply) {
        return {
          ok: false,
          status: 409,
          detail: "Cannot undo: the sequence changed since this patch was applied.",
          current_hash: currentHash,
        };
      }
      const content = `${JSON.stringify(stored.priorSnapshot, null, 2)}\n`;
      await fs.atomicWrite(sequenceAbs, content);
      const hash = createContentHash(content);
      deleteStoredPatch(patchId, docsRoot);
      return { ok: true, kind: "sequence", sequence: stored.priorSnapshot, hash };
    });
  }

  const canvasAbs = join(docsRoot, stored.path);
  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(canvasAbs, async (): Promise<UndoPatchResult> => {
    const fs = docsFs(docsRoot);
    // Re-checked inside the lock, before the read and the write.
    const recheck = fs.check(canvasAbs, "write");
    if (!recheck.ok) return { ok: false, status: recheck.status, detail: `Cannot undo: ${recheck.detail}` };
    let raw: string;
    try {
      raw = await fs.readFile(canvasAbs, "utf8");
    } catch (error) {
      if (isDocsPathRefusal(error)) return { ok: false, status: error.status, detail: `Cannot undo: ${error.message}` };
      return { ok: false, status: 404, detail: `Canvas sidecar not found: ${stored.path}` };
    }
    const currentHash = createContentHash(raw);
    if (currentHash !== stored.hashAfterApply) {
      return {
        ok: false,
        status: 409,
        detail: "Cannot undo: the canvas changed since this patch was applied.",
        current_hash: currentHash,
      };
    }
    const content = `${JSON.stringify(stored.priorSnapshot, null, 2)}\n`;
    await fs.atomicWrite(canvasAbs, content);
    const hash = createContentHash(content);
    deleteStoredPatch(patchId, docsRoot);
    return { ok: true, kind: "canvas", canvas: stored.priorSnapshot, hash };
  });
}

// ---------------------------------------------------------------------------
// annotation_list / annotation_resolve
// ---------------------------------------------------------------------------

// Port note (S-ALIAS): AnnotationListResult stays a TypeScript type: it uses the imported type DocAnnotation.
export type AnnotationListResult =
  | { ok: true; annotations: DocAnnotation[]; hash: string | null }
  | { ok: false; status: number; detail: string };

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** `annotation_list(docPath)` — pass-through to `getBundleAnnotations`. */
export async function annotation_list(
  docsRoot: string,
  docPath: string,
): Promise<AnnotationListResult> {
  const result = await getBundleAnnotations(docsRoot, docPath);
  if (!result.ok) return result;
  return { ok: true, annotations: result.annotations.annotations, hash: result.hash };
}

// Port note (S-ALIAS): AnnotationResolveResult stays a TypeScript type: it uses the imported type AnnotationsDocument.
export type AnnotationResolveResult =
  | { ok: true; annotations: AnnotationsDocument; hash: string }
  | { ok: false; status: number; detail: string; current_hash?: string; held_by?: DraftLockInfo };

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/**
 * `annotation_resolve(annotationId, response?)` — pass-through to
 * `resolveBundleAnnotation`. `response` (an optional agent/human note on why
 * the annotation resolved) is persisted onto the annotation's additive
 * `resolution` field alongside the status flip.
 */
export async function annotation_resolve(
  docsRoot: string,
  docPath: string,
  annotationId: string,
  expectedHash: string | undefined,
  actor?: string,
  response?: string,
): Promise<AnnotationResolveResult> {
  return resolveBundleAnnotation(docsRoot, docPath, annotationId, expectedHash, actor, response);
}

// ---------------------------------------------------------------------------
// proposal_stage / proposal_list
// ---------------------------------------------------------------------------

export const ProposalStageMetadata = Schema.Struct({
  annotationId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  alias: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type ProposalStageMetadata = typeof ProposalStageMetadata.Type

// Port note (S-ALIAS): ProposalStageResult stays a TypeScript type: it uses the imported type StageBundleProposalResult.
export type ProposalStageResult = StageBundleProposalResult;

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/**
 * `proposal_stage(docPath, ops, summary, expectedHash?, actor?, metadata?)` —
 * validates a doc patch without applying it, then persists it for review.
 * `actor` identifies both the proposal's originating agent session and the
 * session used for the draft-lock check.
 */
export async function proposal_stage(
  docsRoot: string,
  docPath: string,
  ops: DocOp[],
  summary: string,
  expectedHash?: string,
  actor?: string,
  metadata?: ProposalStageMetadata,
): Promise<ProposalStageResult> {
  return stageBundleProposal(
    docsRoot,
    docPath,
    {
      ops,
      summary,
      ...(expectedHash !== undefined ? { expectedHash } : {}),
      ...(metadata?.annotationId !== undefined ? { annotationId: metadata.annotationId } : {}),
      ...(metadata?.alias !== undefined ? { alias: metadata.alias } : {}),
      ...(actor !== undefined ? { sessionId: actor } : {}),
    },
    actor,
  );
}

// Port note (S-ALIAS): ProposalListResult stays a TypeScript type: it uses the imported type GetBundleProposalsResult.
export type ProposalListResult = GetBundleProposalsResult;

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** `proposal_list(docPath)` — lists proposals with computed staleness. */
export async function proposal_list(
  docsRoot: string,
  docPath: string,
): Promise<ProposalListResult> {
  return getBundleProposals(docsRoot, docPath);
}

// ---------------------------------------------------------------------------
// changeset_list / changeset_stage
// ---------------------------------------------------------------------------

// Port note (S-ALIAS): ChangeSetListResult stays a TypeScript type: it uses the imported type DocChangeSetView.
export type ChangeSetListResult =
  | { ok: true; changesets: DocChangeSetView[] }
  | ChangeSetFailure;

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** Lists every corpus-level multi-document change-set with live enrichment. */
export async function changeset_list(docsRoot: string): Promise<ChangeSetListResult> {
  // Dynamic imports avoid a runtime cycle: the change-set accept protocol
  // calls undo_patch from this module during prefix rollback.
  const { listChangeSets } = await import("./changesets/changeset-ops");
  return listChangeSets(docsRoot);
}

// Port note (S-ALIAS): ChangeSetStageResult stays a TypeScript type: it uses the imported type DocChangeSetView.
export type ChangeSetStageResult =
  | { ok: true; changeset: DocChangeSetView }
  | ChangeSetFailure;

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** Creates one open multi-document change-set record. */
export async function changeset_stage(
  docsRoot: string,
  input: CreateDocChangeSetInput,
): Promise<ChangeSetStageResult> {
  const { createChangeSet } = await import("./changesets/changeset-ops");
  return createChangeSet(docsRoot, input);
}

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** Binds an open change-set staged on a branch to that branch's pull request. */
export async function changeset_bind(docsRoot: string, id: string, prUrl: string) {
  const { bindChangeSetPullRequest } = await import("./changesets/changeset-ops");
  return bindChangeSetPullRequest(docsRoot, id, prUrl);
}

// ---------------------------------------------------------------------------
// doc_history / doc_history_restore
// ---------------------------------------------------------------------------

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** The saved versions of one page, newest first. */
export async function doc_history(docsRoot: string, docPath: string) {
  const { listDocHistory } = await import("./doc-history-ops");
  return listDocHistory(docsRoot, docPath);
}

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** Restores a page to one version's bytes as a new version (writer `restore`). */
export async function doc_history_restore(docsRoot: string, docPath: string, hash: string, expectedHash?: string, actor?: string) {
  const { restoreDocVersion } = await import("./doc-history-ops");
  return restoreDocVersion(docsRoot, docPath, hash, expectedHash, actor);
}

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** Stages one identity-preserving cross-document block move. */
export async function move_blocks(
  docsRoot: string,
  input: MoveBlocksChangeSetInput,
): Promise<MoveBlocksChangeSetResult> {
  const { moveBlocksChangeSet } = await import("./changesets/move-blocks");
  return moveBlocksChangeSet(docsRoot, input);
}

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** Stages a document merge as move-all plus a final delete-doc tree op. */
export async function merge_docs(
  docsRoot: string,
  input: MergeDocsChangeSetInput,
): Promise<MoveBlocksChangeSetResult> {
  const { mergeDocsChangeSet } = await import("./changesets/move-blocks");
  return mergeDocsChangeSet(docsRoot, input);
}

// Stays async: a thin Promise pass-through; the callee owns the work and its failures.
/** Stages a split as create-doc plus the shared move primitive. */
export async function split_doc(
  docsRoot: string,
  input: SplitDocChangeSetInput,
): Promise<MoveBlocksChangeSetResult> {
  const { splitDocChangeSet } = await import("./changesets/move-blocks");
  return splitDocChangeSet(docsRoot, input);
}

// Re-export so callers only need to import from this one module for the
// whole typed-tool surface.
export { addBundleAnnotation };
