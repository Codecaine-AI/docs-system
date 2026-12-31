import type { BlocksDiscovery } from "@codecaine-ai/docs-model";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import { IS_STATIC, fetchJson, postJson, postJsonEffect, assertWritable, assertWritableEffect, encodePathSegments, bundlePathOf } from "./http";
import { getSessionId } from "../session";
import { Effect, Schema } from "effect"

// Port note (S-STRUCT): BundlePayload stays a TypeScript type: it uses the imported type AnnotationsDocument.
export type BundlePayload = {
  path: string;
  document_path: string;
  doc: unknown;
  doc_hash: string;
  annotations: AnnotationsDocument | null;
  annotations_hash: string | null;
};

export const CanvasPayload = Schema.Struct({
  canvas_path: Schema.mutableKey(Schema.String),
  canvas_document_path: Schema.mutableKey(Schema.String),
  content_hash: Schema.mutableKey(Schema.NullOr(Schema.String)),
  canvas: Schema.mutableKey(Schema.Unknown)
})
export type CanvasPayload = typeof CanvasPayload.Type

export const SequencePayload = Schema.Struct({
  sequence_path: Schema.mutableKey(Schema.String),
  sequence_document_path: Schema.mutableKey(Schema.String),
  content_hash: Schema.mutableKey(Schema.NullOr(Schema.String)),
  sequence: Schema.mutableKey(Schema.Unknown)
})
export type SequencePayload = typeof SequencePayload.Type

export const BacklinkRow = Schema.Struct({
  sourcePath: Schema.mutableKey(Schema.String),
  sourceBlockId: Schema.mutableKey(Schema.String),
  targetKind: Schema.mutableKey(Schema.Literals(["doc", "source"])),
  targetPath: Schema.mutableKey(Schema.String),
  targetSymbol: Schema.mutableKey(Schema.NullOr(Schema.String)),
  targetLine: Schema.mutableKey(Schema.NullOr(Schema.Number)),
  targetSection: Schema.mutableKey(Schema.NullOr(Schema.String)),
  updatedAt: Schema.mutableKey(Schema.String)
})
export type BacklinkRow = typeof BacklinkRow.Type

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
export async function getTree(): Promise<{ tree: DocsTreeNode[] }> {
  if (IS_STATIC) return fetchJson(`data/tree.json`);
  return fetchJson(`api/tree`);
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
export async function getBundle(path: string): Promise<BundlePayload> {
  if (IS_STATIC) return fetchJson(`data/bundles/${encodePathSegments(path)}.json`);
  return fetchJson(`api/bundle?path=${encodeURIComponent(path)}`);
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
export async function getCanvasBySrc(src: string): Promise<CanvasPayload> {
  if (IS_STATIC) {
    const canvas = await fetchJson<unknown>(`data/files/${encodePathSegments(src)}`);
    return {
      canvas_path: src,
      canvas_document_path: `docs/${src}`,
      content_hash: null,
      canvas,
    };
  }
  return fetchJson(`api/canvas?src=${encodeURIComponent(src)}`);
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
export async function getSequenceBySrc(src: string): Promise<SequencePayload> {
  if (IS_STATIC) {
    const sequence = await fetchJson<unknown>(`data/files/${encodePathSegments(src)}`);
    return {
      sequence_path: src,
      sequence_document_path: `docs/${src}`,
      content_hash: null,
      sequence,
    };
  }
  return fetchJson(`api/sequence?src=${encodeURIComponent(src)}`);
}

/** URL an `image` block's docs-root-relative src is served at. */
export function assetUrl(path: string): string {
  if (IS_STATIC) return `data/files/${encodePathSegments(path)}`;
  return `api/asset?path=${encodeURIComponent(path)}`;
}

export const UploadVideoAssetResponse = Schema.Struct({
  src: Schema.mutableKey(Schema.String),
  path: Schema.mutableKey(Schema.String),
  document_path: Schema.mutableKey(Schema.String),
  content_type: Schema.mutableKey(Schema.String),
  size: Schema.mutableKey(Schema.Number),
  filename: Schema.mutableKey(Schema.String)
})
export type UploadVideoAssetResponse = typeof UploadVideoAssetResponse.Type

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
/**
 * Uploads a video file into the doc bundle's `assets/videos/` via the strict
 * `/api/assets/video` route (video-extension/MIME allowlist, 64MB cap,
 * collision-suffixed naming). `src` in the response is the bundle-relative
 * `./assets/videos/<name>` a `video` block's props carry — the same shape
 * `assetUrl` + `resolveBundleAssetSrc` already resolve at render time.
 */
export async function uploadVideoAsset(
  path: string,
  file: File,
): Promise<UploadVideoAssetResponse> {
  assertWritable("Uploading videos");
  const form = new FormData();
  form.append("file", file);
  form.append("bundlePath", bundlePathOf(path));
  return fetchJson(`api/assets/video`, { method: "POST", body: form });
}

let staticBacklinksPromise: Promise<Record<string, BacklinkRow[]>> | null = null;

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
export async function getBacklinks(target: string): Promise<BacklinkRow[]> {
  if (IS_STATIC) {
    staticBacklinksPromise ??= fetchJson<Record<string, BacklinkRow[]>>(`data/backlinks.json`);
    const map = await staticBacklinksPromise;
    return map[target] ?? [];
  }
  const payload = await fetchJson<{ target: string; backlinks: BacklinkRow[] }>(
    `api/backlinks?target=${encodeURIComponent(target)}`,
  );
  return payload.backlinks;
}
// ---------------------------------------------------------------------------
// Doc ops (serve only)
// ---------------------------------------------------------------------------

// Port note (S-STRUCT): ApplyDocOpsResponse stays a TypeScript type: it uses the imported type DocOp.
export type ApplyDocOpsResponse = {
  normalization?: { ops: DocOp[]; message: string };
  doc: DocDocument;
  hash: string;
  patch_id: string;
};

// Old hubs require a title even for a new, untitled HTML block. Supply
// their default only on the wire. Never change a pasted or restored title.
function untitledHtml(op: DocOp): op is Extract<DocOp, { type: "insertBlock" }> {
  return op.type === "insertBlock" && op.blockType === "html" && !Object.hasOwn(op.props, "title");
}

async function editorOps(ops: DocOp[]): Promise<DocOp[]> {
  if (!ops.some(untitledHtml)) return ops;
  const discovery = await fetchJson<BlocksDiscovery>("api/blocks", { cache: "no-store" });
  const html = discovery.components.flatMap(c => c.types).find(t => t.type === "html")?.state;
  if (discovery.schemaVersion !== 2 || !html?.required?.includes("html")) {
    throw new Error("Cannot confirm the server's HTML format. Your edits are kept.");
  }
  if (!html.required.includes("title")) return ops;
  return ops.map(op => untitledHtml(op)
    ? { ...op, props: { ...op.props, title: "HTML diagram" } }
    : op);
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
/**
 * Applies a block-op batch with the current doc hash as precondition.
 * Throws `ApiError` with status 409 (stale hash — payload carries
 * `current_hash`) or 423 (draft lock held by another session — payload
 * carries `held_by`).
 */
export async function applyDocOps(
  path: string,
  ops: DocOp[],
  expectedHash?: string,
): Promise<ApplyDocOpsResponse> {
  assertWritable("Saving");
  return postJson(`api/ops`, {
    path: bundlePathOf(path),
    ops: await editorOps(ops),
    // A cut can save before paste. Older servers ignore this request field.
    preserves_media_text: true,
    expected_hash: expectedHash,
    session_id: getSessionId(),
  });
}

// ---------------------------------------------------------------------------
// Undo (serve only)
// ---------------------------------------------------------------------------

export const UndoResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), alreadyUndone: Schema.mutableKey(Schema.Boolean), detail: Schema.mutableKey(Schema.String) })])
export type UndoResult = typeof UndoResult.Type

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
/**
 * Replays the stored inverse of a patch. Single-use: a second undo of the
 * same patch id 404s, surfaced as `alreadyUndone`.
 */
/** Sets doc.json's title, the page H1. The folder name, and so the URL, stays. */
export async function setDocTitle(path: string, title: string, expectedHash: string): Promise<{ ok: true }> {
  assertWritable("Title change");
  return postJson(`api/title`, { path, title, expected_hash: expectedHash });
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
/** Moves/renames a bundle folder; the server rewrites inbound references. */
async function moveDoc(
  fromPath: string,
  toPath: string,
): Promise<{ moved: string[]; rewrittenSources: string[]; failures: string[] }> {
  assertWritable("Move");
  return postJson(`api/move`, { fromPath, toPath, session_id: getSessionId() });
}

/**
 * An ApiError from the undo route becomes a result; a static export still fails with ApiError 405.
 * With `sessionId`, that session's own draft lock does not refuse the undo.
 */
export function undoPatch(patchId: string, sessionId?: string): Promise<UndoResult> {
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* assertWritableEffect("Undo");
      return yield* postJsonEffect(`api/undo`, { patch_id: patchId, session_id: sessionId }).pipe(
        Effect.as<UndoResult>({ ok: true }),
        Effect.catchTag("ApiError", (error) =>
          Effect.succeed<UndoResult>({
            ok: false,
            alreadyUndone: error.status === 404,
            detail: error.status === 404 ? "Already undone." : error.message,
          }),
        ),
      );
    }),
  );
}
