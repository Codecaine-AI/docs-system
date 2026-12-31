import { lintDocument, formatLintReport, headingCaseFixOps, titleHeadingFixOps, type LintReport } from "@codecaine-ai/docs-model/lint";
import { textMeasureReady } from "./text-measure";
import { randomUUID } from "node:crypto";
import { dirname, join, relative, sep } from "node:path";

import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { serializeDocDocument, validateDocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { applyOps, type DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type {
  AnnotationsDocument,
  AnnotationTarget,
  DocAnnotation,
  DocAnnotationReply,
  DocAnnotationThread,
} from "@codecaine-ai/docs-model/annotations-schema";
import {
  docTargetFingerprint,
  validateAnnotationsDocument,
} from "@codecaine-ai/docs-model/annotations-schema";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { docsFs, isDocsPathRefusal } from "@codecaine-ai/docs-index/safe-path";

import { withPathLock } from "./path-mutex";
import { createContentHash } from "./content-hash";
import { draftLockStore, type DraftLockInfo } from "./draft-locks";
import {
  ANNOTATIONS_SIDECAR_FILENAME,
  isValidAnnotationTarget,
  loadDocBundle,
  normalizeBundlePath,
  readAnnotationsSidecar,
  writeAnnotationsSidecar,
} from "./bundle";
import { indexDocSourceBestEffort } from "./backlinks-cache";
import { deleteStoredPatch, recordDocPatch } from "./patch-ledger";
import { restoreFileWrite, type SidecarWrite } from "./sidecar-rollback";
import {
  currentDocWriter,
  listDocVersions,
  readDocVersionBytes,
  recordDocVersionEffect,
  type RecordDocVersionMeta,
} from "./doc-history";
import { FsError, runFsPromise } from "./fs-effect";
import { Data, Effect, Schema } from "effect"

// Port note (S-ALIAS): ApplyDocOpsResult stays a TypeScript type: it uses the imported type DocDocument.
/**
 * The docs mutation core: apply typed DocOps to a bundle's doc.json, and
 * add/resolve annotations on its sidecar. Every mutation carries the full
 * contract: validate -> content-hash precondition (409) -> draft-lock
 * precondition (423) -> apply -> full-document revalidation (422) ->
 * atomic persist -> record inverse in the undo ledger -> (fire-and-forget)
 * backlinks reindex. The entire
 * read-check-apply-write sequence runs inside `withPathLock`, keyed on the
 * target file's resolved absolute path, so two concurrent callers can never
 * both pass the hash check against the same pre-write state and race each
 * other's write.
 */

export type ApplyDocOpsResult =
  | { ok: true; doc: DocDocument; hash: string; patchId: string; inverse: DocOp[]; lint: LintReport; normalization?: { ops: DocOp[]; message: string } }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      issues?: unknown;
      lint?: LintReport;
      held_by?: DraftLockInfo;
    };

/** The refusal text of a page write with no hash under CODECAINE_DOCS_REQUIRE_HASH=1 (428). */
export const PAGE_HASH_REQUIRED = "This docs server requires the page hash: read the page and send its hash as expected_hash.";
/**
 * CODECAINE_DOCS_REQUIRE_HASH=1: a page write that sends no hash is refused
 * with 428. Off by default, so a write with no hash lands as before.
 */
export function pageHashRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CODECAINE_DOCS_REQUIRE_HASH === "1";
}

/** A page write the page history or the docs-root chokepoint refused. The save fails with this status and message. */
class DocWriteRefused extends Data.TaggedError("DocWriteRefused")<{
  readonly status: number;
  readonly message: string;
}> {}

/**
 * Records the page version, then writes the page. The version goes to the page history before the
 * page changes (doc-history.ts gives the order), so a failed history write fails the save; recordDocVersion
 * logs the reason. The page write goes through the docs-root chokepoint, re-checked inside the path lock.
 * A refusal of either step (a lost root answers 503) fails with DocWriteRefused and keeps its status.
 * Any other failure stays an FsError with the original error.
 */
const persistDocVersionAndPage = Effect.fnUntraced(function* (
  docsRoot: string,
  bundlePath: string,
  jsonAbs: string,
  serialized: string,
  meta: RecordDocVersionMeta,
) {
  yield* recordDocVersionEffect(docsRoot, bundlePath, serialized, meta).pipe(
    Effect.mapError((error) => new DocWriteRefused({ status: error.status, message: error.message })),
  );
  yield* docsFs(docsRoot).atomicWriteEffect(jsonAbs, serialized).pipe(
    Effect.mapError((error): DocWriteRefused | FsError =>
      isDocsPathRefusal(error)
        ? new DocWriteRefused({ status: error.status, message: error.message })
        : new FsError({ cause: error }),
    ),
  );
});

// Editor undo crosses the save boundary as an insert. Only recover values
// from the same page and block. A move out of a removed subtree gets a fresh
// id, so match it once against a block removed in this very batch.
async function restoredVisuals(root: string, path: string, doc: DocDocument, ops: DocOp[]) {
  const pending = ops.filter((op): op is Extract<DocOp, { type: "insertBlock" }> =>
    op.type === "insertBlock" && typeof op.props === "object" && op.props !== null && (
      (op.blockType === "html" && ("title" in op.props || "caption" in op.props)) ||
      (op.blockType === "video" && "title" in op.props)
    ));
  if (!pending.length) return;
  const restored = new Map<string, DocBlock>();
  // Validate the whole batch before consulting history. The result gives
  // the exact list of removed blocks, including descendants of a deletion.
  const replay = applyOps(doc, ops, () => randomUUID(), { storedProps: true });
  if (!replay.ok) return;
  const removed = new Set(Object.keys(doc.blocks).filter(id => !Object.hasOwn(replay.doc.blocks, id)));
  for (const op of pending) {
    for (const id of removed) {
      const old = doc.blocks[id];
      if (!old || old.type !== op.blockType || old.props.title !== op.props.title) continue;
      if (old.type === "html" && old.props.caption !== op.props.caption) continue;
      restored.set(op.blockId, old);
      removed.delete(id);
      break;
    }
  }
  if (restored.size === pending.length) return restored;
  // Only deletion snapshots can prove an earlier editor undo. No history
  // reads on normal inserts or edits, and no request-selected blob paths.
  async function snapshot(hash: string) {
    const bytes = await readDocVersionBytes(root, hash);
    if (!bytes) return;
    let parsed: unknown;
    try { parsed = JSON.parse(bytes.toString("utf8")); } catch { return; }
    const saved = validateDocDocument(parsed);
    return saved.ok && saved.document.id === doc.id ? saved.document.blocks : undefined;
  }
  const versions = await listDocVersions(root, path);
  for (const version of versions.reverse()) {
    if (!version.prevHash || !version.ops?.some(op =>
      typeof op === "object" && op !== null && "type" in op && op.type === "deleteBlock")) continue;
    const before = await snapshot(version.prevHash);
    if (!before || !pending.some(op => !restored.has(op.blockId) && before[op.blockId])) continue;
    const after = await snapshot(version.hash);
    if (!after) continue;
    for (const op of pending) {
      const old = before[op.blockId];
      if (old?.type === op.blockType && !after[op.blockId] && !restored.has(op.blockId)) {
        restored.set(op.blockId, old);
      }
    }
    if (restored.size === pending.length) break;
  }
  return restored;
}

// Stays async: the Promise API of the write path; its I/O step is the Effect persistDocVersionAndPage.
/**
 * Applies a batch of typed DocOp mutations to a bundle's doc.json. The
 * `inverse` ops returned by applyOps are recorded in the shared undo ledger
 * keyed by a freshly minted `patchId`, so ANY successful apply — a UI save,
 * an agent tool call, a move-doc rewrite — is undoable through `undo_patch`.
 */
export async function applyDocOpsToBundle(
  docsRoot: string,
  path: string,
  ops: DocOp[],
  expectedHash: string | undefined,
  sessionId?: string,
  options?: {
    validateProps?: boolean;
    storedProps?: boolean;
    lintPhase?: "draft" | "complete";
    normalize?: boolean;
    onWritten?: (rollback: () => Promise<string | undefined>) => void;
  },
): Promise<ApplyDocOpsResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }

  // Stays async: the Promise path mutex takes an async callback; the persist step is the Effect.
  return withPathLock(jsonAbs, async (): Promise<ApplyDocOpsResult> => {
    const loaded = await loadDocBundle(docsRoot, path);
    if ("error" in loaded) {
      return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
    }
    if (!expectedHash && pageHashRequired()) {
      return {
        ok: false,
        status: 428,
        detail: PAGE_HASH_REQUIRED,
        current_hash: loaded.docHash,
      };
    }
    if (expectedHash && expectedHash !== loaded.docHash) {
      return {
        ok: false,
        status: 409,
        detail: "Doc bundle is stale; reload before applying ops.",
        current_hash: loaded.docHash,
        expected_hash: expectedHash,
      };
    }

    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation(
      { kind: "doc", path: loaded.bundlePath },
      sessionId,
    );
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }

    const restoredBlocks = options?.storedProps || options?.validateProps === false
      ? undefined
      : await restoredVisuals(docsRoot, loaded.bundlePath, loaded.document, ops);
    const result = applyOps(loaded.document, ops, () => randomUUID(), { ...options, restoredBlocks });
    if (!result.ok) {
      return { ok: false, status: 400, detail: "Doc ops failed to apply", issues: result.issues };
    }

    // Write gate (invariant): no accepted write may produce bytes that fail
    // `validateDocDocument` on reload — a doc.json that saves but cannot load
    // bricks the whole bundle in the UI. Op application is shallower than
    // load-time validation (e.g. delta span `attributes` are copied verbatim,
    // so a malformed `reference` sails through applyOps), so the FULL
    // resulting document is revalidated here, in memory, before any bytes
    // touch disk. Failure -> 422 with the validator's issues; the on-disk
    // file is untouched. Persisting the validator's normalized `document`
    // (not `result.doc`) also guarantees the written bytes are the canonical
    // form the next load's hash derivation expects.
    let validated = validateDocDocument(result.doc);
    if (!validated.ok) {
      return {
        ok: false,
        status: 422,
        detail: "Doc ops produced an invalid document; save rejected.",
        issues: validated.issues,
      };
    }

    // Normalize inside the same lock and undo unit, before linting or persistence.
    // Undo deliberately bypasses this step to restore the exact previous state.
    const removeTitle = options?.normalize === false ? [] : titleHeadingFixOps(validated.document);
    const caseFixes = options?.normalize === false ? [] : headingCaseFixOps(loaded.document, validated.document)
      .filter(op => !removeTitle.some(removal => removal.type === "deleteBlock" && removal.blockId === op.blockId));
    const normalizationOps = [...removeTitle, ...caseFixes];
    let inverse = result.inverse;
    if (normalizationOps.length) {
      const normalized = applyOps(validated.document, normalizationOps);
      if (!normalized.ok) return { ok: false, status: 422, detail: "Title cleanup failed; save rejected.", issues: normalized.issues };
      validated = validateDocDocument(normalized.doc);
      if (!validated.ok) return { ok: false, status: 422, detail: "Title cleanup produced an invalid document; save rejected.", issues: validated.issues };
      inverse = [...normalized.inverse, ...inverse];
    }
    const normalization = normalizationOps.length ? {
      ops: normalizationOps,
      message: [
        removeTitle.length ? "Removed the opening H1 that repeated the display title." : "",
        caseFixes.length ? "Applied Title Case to edited headings." : "",
      ].filter(Boolean).join(" "),
    } : undefined;

    await textMeasureReady();
    const lint = lintDocument(validated.document, {
      phase: options?.lintPhase ?? "draft",
      baseline: loaded.document,
    });
    if (lint.blocking.length > 0) {
      return { ok: false, status: 422, detail: formatLintReport(lint), issues: lint.blocking, lint };
    }

    const serialized = serializeDocDocument(validated.document);
    const refused = await runFsPromise(
      persistDocVersionAndPage(docsRoot, loaded.bundlePath, loaded.jsonAbs, serialized, {
        writer: currentDocWriter(sessionId ? `session ${sessionId}` : "docs-server"),
        ops: [...(normalizationOps.length ? [...ops, ...normalizationOps] : ops)],
        previous: loaded.rawBytes,
      }).pipe(
        Effect.as(undefined),
        Effect.catchTag("DocWriteRefused", (refusal) => Effect.succeed(refusal)),
      ),
    );
    if (refused) return { ok: false, status: refused.status, detail: refused.message };
    const hash = createContentHash(serialized);
    const patchId = randomUUID();
    const filePath = relative(docsRoot, loaded.jsonAbs).split(sep).join("/");
    recordDocPatch(patchId, loaded.bundlePath, inverse, hash, docsRoot, filePath);

    // Best-effort backlinks re-index — fire-and-forget, must never fail or
    // delay the save this just committed to disk.
    void indexDocSourceBestEffort(docsRoot, filePath, validated.document);

    // Stays async: the rollback is a Promise callback the caller runs later, under the path mutex.
    options?.onWritten?.(() => withPathLock(loaded.jsonAbs, async () => {
      const detail = await restoreFileWrite(docsRoot, {
        path: loaded.jsonAbs,
        before: loaded.rawBytes,
        after: serialized,
      }, "Document");
      deleteStoredPatch(patchId, docsRoot);
      if (!detail) void indexDocSourceBestEffort(docsRoot, filePath, loaded.document);
      return detail;
    }));

    return { ok: true, doc: validated.document, hash, patchId, inverse, lint, ...(normalization ? { normalization } : {}) };
  });
}

// ---------------------------------------------------------------------------
// Annotations
// ---------------------------------------------------------------------------

/** A bundle's `annotations.json` sidecar path (write target and path-lock key). */
function annotationsSidecarAbs(jsonAbs: string): string {
  return join(dirname(jsonAbs), ANNOTATIONS_SIDECAR_FILENAME);
}

// Port note (S-ALIAS): BundleAnnotationsReadResult stays a TypeScript type: it uses the imported type AnnotationsDocument.
export type BundleAnnotationsReadResult =
  | { ok: true; annotations: AnnotationsDocument; hash: string | null }
  | { ok: false; status: number; detail: string };

// Stays async: every failure is already a typed result value (status + detail).
/** Reads a bundle's annotations sidecar ("no annotations.json yet" is a valid empty state). */
export async function getBundleAnnotations(
  docsRoot: string,
  path: string,
): Promise<BundleAnnotationsReadResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }
  const annotationsAbs = annotationsSidecarAbs(jsonAbs);
  const result = await readAnnotationsSidecar(docsRoot, annotationsAbs);
  if ("error" in result) {
    return { ok: false, status: result.error.status, detail: result.error.detail };
  }
  return { ok: true, annotations: result.annotations, hash: result.hash };
}

export const AddBundleAnnotationInput = Schema.Struct({
  target: Schema.mutableKey(Schema.Unknown),
  body: Schema.mutableKey(Schema.String),
  intent: Schema.mutableKey(Schema.Literals(["note", "agent-request"])),
  author: Schema.mutableKey(Schema.String),
  expectedHash: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type AddBundleAnnotationInput = typeof AddBundleAnnotationInput.Type

// Port note (S-ALIAS): AddBundleAnnotationResult stays a TypeScript type: it uses the imported type DocAnnotation.
export type AddBundleAnnotationResult =
  | { ok: true; annotation: DocAnnotation; annotations: AnnotationsDocument; hash: string }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      held_by?: DraftLockInfo;
    };

// Stays async: every failure is already a typed result value (status + detail).
/** Adds an annotation to a bundle's sidecar (hash precondition + draft-lock guard). */
export async function addBundleAnnotation(
  docsRoot: string,
  path: string,
  input: AddBundleAnnotationInput,
  sessionId?: string,
): Promise<AddBundleAnnotationResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }
  if (!isValidAnnotationTarget(input.target)) {
    return { ok: false, status: 400, detail: "Annotation target is invalid" };
  }
  const loaded = await loadDocBundle(docsRoot, path);
  if ("error" in loaded) {
    return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
  }
  const annotationsAbs = annotationsSidecarAbs(jsonAbs);
  const bundlePath = normalizeBundlePath(path);

  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(annotationsAbs, async (): Promise<AddBundleAnnotationResult> => {
    const existing = await readAnnotationsSidecar(docsRoot, annotationsAbs);
    if ("error" in existing) {
      return { ok: false, status: existing.error.status, detail: existing.error.detail };
    }
    if (input.expectedHash && input.expectedHash !== existing.hash) {
      return {
        ok: false,
        status: 409,
        detail: "Annotations sidecar is stale; reload before adding an annotation.",
        ...(existing.hash !== null ? { current_hash: existing.hash } : {}),
        expected_hash: input.expectedHash,
      };
    }

    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: bundlePath }, sessionId);
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }

    const annotation: DocAnnotation = {
      id: randomUUID(),
      target: (() => {
        const target = input.target as AnnotationTarget;
        const fingerprint = docTargetFingerprint(loaded.document, target);
        return fingerprint === null ? target : { ...target, fingerprint };
      })(),
      body: input.body,
      intent: input.intent,
      author: input.author,
      status: "open",
      createdAt: new Date().toISOString(),
    };
    const nextDocument: AnnotationsDocument = {
      schemaVersion: 1,
      annotations: [...existing.annotations.annotations, annotation],
    };
    const validated = validateAnnotationsDocument(nextDocument);
    if (!validated.ok) {
      return {
        ok: false,
        status: 422,
        detail: `Annotation failed schema validation: ${validated.issues
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join("; ")}`,
      };
    }
    const written = await writeAnnotationsSidecar(docsRoot, annotationsAbs, validated.document);
    return { ok: true, annotation, annotations: validated.document, hash: written.hash };
  });
}

export const AddBundleAnnotationReplyInput = Schema.Struct({
  body: Schema.mutableKey(Schema.String),
  author: Schema.mutableKey(Schema.String),
  expectedHash: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type AddBundleAnnotationReplyInput = typeof AddBundleAnnotationReplyInput.Type

// Port note (S-ALIAS): AddBundleAnnotationReplyResult stays a TypeScript type: it uses the imported type DocAnnotationReply.
export type AddBundleAnnotationReplyResult =
  | { ok: true; reply: DocAnnotationReply; annotations: AnnotationsDocument; hash: string }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      held_by?: DraftLockInfo;
    };

// Stays async: every failure is already a typed result value (status + detail).
/** Adds a reply to an annotation's thread under the sidecar hash + draft-lock guards. */
export async function addBundleAnnotationReply(
  docsRoot: string,
  path: string,
  annotationId: string,
  input: AddBundleAnnotationReplyInput,
  sessionId?: string,
): Promise<AddBundleAnnotationReplyResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }
  const annotationsAbs = annotationsSidecarAbs(jsonAbs);
  const bundlePath = normalizeBundlePath(path);

  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(annotationsAbs, async (): Promise<AddBundleAnnotationReplyResult> => {
    const existing = await readAnnotationsSidecar(docsRoot, annotationsAbs);
    if ("error" in existing) {
      return { ok: false, status: existing.error.status, detail: existing.error.detail };
    }
    if (input.expectedHash && input.expectedHash !== existing.hash) {
      return {
        ok: false,
        status: 409,
        detail: "Annotations sidecar is stale; reload before adding a reply.",
        ...(existing.hash !== null ? { current_hash: existing.hash } : {}),
        expected_hash: input.expectedHash,
      };
    }
    const annotationIndex = existing.annotations.annotations.findIndex(
      (annotation) => annotation.id === annotationId,
    );
    if (annotationIndex < 0) {
      return { ok: false, status: 404, detail: `Annotation not found: ${annotationId}` };
    }

    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: bundlePath }, sessionId);
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }

    const reply: DocAnnotationReply = {
      id: randomUUID(),
      author: input.author,
      body: input.body,
      createdAt: new Date().toISOString(),
    };
    const nextAnnotations = existing.annotations.annotations.map((annotation, index) =>
      index === annotationIndex
        ? { ...annotation, replies: [...(annotation.replies ?? []), reply] }
        : annotation,
    );
    const nextDocument: AnnotationsDocument = { schemaVersion: 1, annotations: nextAnnotations };
    const validated = validateAnnotationsDocument(nextDocument);
    if (!validated.ok) {
      return {
        ok: false,
        status: 422,
        detail: `Annotation failed schema validation: ${validated.issues
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join("; ")}`,
      };
    }
    const written = await writeAnnotationsSidecar(docsRoot, annotationsAbs, validated.document);
    return { ok: true, reply, annotations: validated.document, hash: written.hash };
  });
}

// Port note (S-ALIAS): ResolveBundleAnnotationResult stays a TypeScript type: it uses the imported type AnnotationsDocument.
export type ResolveBundleAnnotationResult =
  | { ok: true; annotations: AnnotationsDocument; hash: string }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      held_by?: DraftLockInfo;
    };

// Stays async: every failure is already a typed result value (status + detail).
/**
 * Flips an annotation to `resolved` (with an optional resolution note
 * persisted on the annotation's additive `resolution` field). Hash
 * precondition + draft-lock guard, inside the sidecar's path lock.
 */
export async function resolveBundleAnnotation(
  docsRoot: string,
  path: string,
  annotationId: string,
  expectedHash: string | undefined,
  sessionId?: string,
  response?: string,
): Promise<ResolveBundleAnnotationResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }
  const annotationsAbs = annotationsSidecarAbs(jsonAbs);
  const bundlePath = normalizeBundlePath(path);

  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(annotationsAbs, async (): Promise<ResolveBundleAnnotationResult> => {
    const existing = await readAnnotationsSidecar(docsRoot, annotationsAbs);
    if ("error" in existing) {
      return { ok: false, status: existing.error.status, detail: existing.error.detail };
    }
    if (expectedHash && expectedHash !== existing.hash) {
      return {
        ok: false,
        status: 409,
        detail: "Annotations sidecar is stale; reload before resolving.",
        ...(existing.hash !== null ? { current_hash: existing.hash } : {}),
        expected_hash: expectedHash,
      };
    }
    const annotationIndex = existing.annotations.annotations.findIndex(
      (annotation) => annotation.id === annotationId,
    );
    if (annotationIndex < 0) {
      return { ok: false, status: 404, detail: `Annotation not found: ${annotationId}` };
    }

    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: bundlePath }, sessionId);
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }

    const nextAnnotations = existing.annotations.annotations.map((annotation, index) =>
      index === annotationIndex
        ? {
            ...annotation,
            status: "resolved" as const,
            ...(response !== undefined ? { resolution: response } : {}),
          }
        : annotation,
    );
    const nextDocument: AnnotationsDocument = { schemaVersion: 1, annotations: nextAnnotations };
    const validated = validateAnnotationsDocument(nextDocument);
    if (!validated.ok) {
      return {
        ok: false,
        status: 422,
        detail: `Annotation failed schema validation: ${validated.issues
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join("; ")}`,
      };
    }
    const written = await writeAnnotationsSidecar(docsRoot, annotationsAbs, validated.document);
    return { ok: true, annotations: validated.document, hash: written.hash };
  });
}

// Port note (S-STRUCT): SetBundleAnnotationThreadInput stays a TypeScript type: it uses the imported type DocAnnotationThread.
export type SetBundleAnnotationThreadInput = {
  /** The thread to bind, or null to clear the binding. */
  thread: DocAnnotationThread | null;
  expectedHash?: string;
};

// Port note (S-ALIAS): SetBundleAnnotationThreadResult stays a TypeScript type: it uses the imported type DocAnnotation.
export type SetBundleAnnotationThreadResult =
  | { ok: true; annotation: DocAnnotation; annotations: AnnotationsDocument; hash: string }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      expected_hash?: string;
      held_by?: DraftLockInfo;
    };

// Stays async: every failure is already a typed result value (status + detail).
/**
 * Sets or clears an annotation's `thread` binding under the sidecar hash +
 * draft-lock guards. Leaves `status` unchanged: a bound request stays open.
 */
export async function setBundleAnnotationThread(
  docsRoot: string,
  path: string,
  annotationId: string,
  input: SetBundleAnnotationThreadInput,
  sessionId?: string,
): Promise<SetBundleAnnotationThreadResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }
  const annotationsAbs = annotationsSidecarAbs(jsonAbs);
  const bundlePath = normalizeBundlePath(path);

  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(annotationsAbs, async (): Promise<SetBundleAnnotationThreadResult> => {
    const existing = await readAnnotationsSidecar(docsRoot, annotationsAbs);
    if ("error" in existing) {
      return { ok: false, status: existing.error.status, detail: existing.error.detail };
    }
    if (input.expectedHash && input.expectedHash !== existing.hash) {
      return {
        ok: false,
        status: 409,
        detail: "Annotations sidecar is stale; reload before setting the thread.",
        ...(existing.hash !== null ? { current_hash: existing.hash } : {}),
        expected_hash: input.expectedHash,
      };
    }
    const current = existing.annotations.annotations.find((annotation) => annotation.id === annotationId);
    if (!current) {
      return { ok: false, status: 404, detail: `Annotation not found: ${annotationId}` };
    }

    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: bundlePath }, sessionId);
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }

    const { thread: _previous, ...unbound } = current;
    const annotation: DocAnnotation = input.thread ? { ...unbound, thread: input.thread } : unbound;
    const nextDocument: AnnotationsDocument = {
      schemaVersion: 1,
      annotations: existing.annotations.annotations.map((item) => (item.id === annotationId ? annotation : item)),
    };
    const validated = validateAnnotationsDocument(nextDocument);
    if (!validated.ok) {
      return {
        ok: false,
        status: 422,
        detail: `Annotation failed schema validation: ${validated.issues
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join("; ")}`,
      };
    }
    const written = await writeAnnotationsSidecar(docsRoot, annotationsAbs, validated.document);
    return { ok: true, annotation, annotations: validated.document, hash: written.hash };
  });
}

export const AttachAgentRunInput = Schema.Struct({
  annotationId: Schema.mutableKey(Schema.String),
  sessionId: Schema.mutableKey(Schema.String),
  patchId: Schema.mutableKey(Schema.String),
  summary: Schema.mutableKey(Schema.String),
  changedIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String)))
})
export type AttachAgentRunInput = typeof AttachAgentRunInput.Type

// Port note (S-ALIAS): AttachAgentRunResult stays a TypeScript type: it uses the imported type DocAnnotation.
export type AttachAgentRunResult =
  | { ok: true; annotation: DocAnnotation; annotations: AnnotationsDocument; hash: string }
  | { ok: false; status: number; detail: string };

// Stays async: every failure is already a typed result value (status + detail).
/**
 * Records a completed agent run on its originating annotation
 * (`agentRun: {sessionId, patchId, summary, changedIds}`) and flips the
 * annotation to `resolved`. No `expectedHash`/draft-lock precondition here:
 * by the time this is called, the host route has ALREADY applied the agent's
 * mutation via `doc_update_blocks`/`canvas_apply_patch` (which enforce the
 * hash + draft-lock preconditions on the DOC/CANVAS being edited) — this
 * step only writes to `annotations.json`, a different file. Still runs
 * inside `withPathLock` on the sidecar so it can't race a concurrent
 * annotation mutation.
 */
export async function attachAgentRunToAnnotation(
  docsRoot: string,
  path: string,
  input: AttachAgentRunInput,
  onWritten?: (write: SidecarWrite) => void,
): Promise<AttachAgentRunResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  }
  const annotationsAbs = annotationsSidecarAbs(jsonAbs);

  // Stays async: the Promise path mutex takes an async callback; failures are typed result values.
  return withPathLock(annotationsAbs, async (): Promise<AttachAgentRunResult> => {
    const existing = await readAnnotationsSidecar(docsRoot, annotationsAbs);
    if ("error" in existing) {
      return { ok: false, status: existing.error.status, detail: existing.error.detail };
    }
    const annotationIndex = existing.annotations.annotations.findIndex(
      (annotation) => annotation.id === input.annotationId,
    );
    if (annotationIndex < 0 || existing.raw === null) {
      return { ok: false, status: 404, detail: `Annotation not found: ${input.annotationId}` };
    }

    let updatedAnnotation: DocAnnotation | undefined;
    const nextAnnotations = existing.annotations.annotations.map((annotation, index) => {
      if (index !== annotationIndex) return annotation;
      updatedAnnotation = {
        ...annotation,
        status: "resolved" as const,
        agentRun: {
          sessionId: input.sessionId,
          patchId: input.patchId,
          summary: input.summary,
          changedIds: input.changedIds,
        },
      };
      return updatedAnnotation;
    });
    const nextDocument: AnnotationsDocument = { schemaVersion: 1, annotations: nextAnnotations };
    const validated = validateAnnotationsDocument(nextDocument);
    if (!validated.ok) {
      return {
        ok: false,
        status: 422,
        detail: `Annotation failed schema validation: ${validated.issues
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join("; ")}`,
      };
    }
    const written = await writeAnnotationsSidecar(docsRoot, annotationsAbs, validated.document);
    onWritten?.({ path: annotationsAbs, before: existing.raw, after: written.content });
    if (!updatedAnnotation) {
      return { ok: false, status: 500, detail: "Failed to attach agent run to annotation" };
    }
    return {
      ok: true,
      annotation: updatedAnnotation,
      annotations: validated.document,
      hash: written.hash,
    };
  });
}
