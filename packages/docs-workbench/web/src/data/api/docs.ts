import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import { ApiError, IS_STATIC, fetchJson, postJson, assertWritable, encodePathSegments, bundlePathOf } from "./http";
import { getSessionId } from "../session";
import { Schema } from "effect"

// TODO(port:S-STRUCT) BundlePayload stays a TypeScript type: it uses the imported type AnnotationsDocument.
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

// TODO(port:A-FN): getTree: it returns `fetchJson(`data/tree.json`)`, which may be a Promise
export async function getTree(): Promise<{ tree: DocsTreeNode[] }> {
  if (IS_STATIC) return fetchJson(`data/tree.json`);
  return fetchJson(`api/tree`);
}

// TODO(port:A-FN): getBundle: it returns `fetchJson(`data/bundles/${encodePathSegments(...`, which may be a Promise
export async function getBundle(path: string): Promise<BundlePayload> {
  if (IS_STATIC) return fetchJson(`data/bundles/${encodePathSegments(path)}.json`);
  return fetchJson(`api/bundle?path=${encodeURIComponent(path)}`);
}

// TODO(port:A-FN): getCanvasBySrc: it returns `fetchJson(`api/canvas?src=${encodeURIComponen...`, which may be a Promise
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

// TODO(port:A-FN): getSequenceBySrc: it returns `fetchJson(`api/sequence?src=${encodeURICompon...`, which may be a Promise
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

// TODO(port:A-FN): uploadVideoAsset: it returns `fetchJson(`api/assets/video`, { method: "POST...`, which may be a Promise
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

// TODO(port:A-FN): getBacklinks: convertible: no await or throw in try, no runner in reach, no returned Promise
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

// TODO(port:S-STRUCT) ApplyDocOpsResponse stays a TypeScript type: it uses the imported type DocOp.
export type ApplyDocOpsResponse = {
  normalization?: { ops: DocOp[]; message: string };
  doc: DocDocument;
  hash: string;
  patch_id: string;
};

// TODO(port:A-FN): applyDocOps: it returns `postJson(`api/ops`, { path: bundlePathOf(path...`, which may be a Promise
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
    ops,
    expected_hash: expectedHash,
    session_id: getSessionId(),
  });
}

// ---------------------------------------------------------------------------
// Undo (serve only)
// ---------------------------------------------------------------------------

export const UndoResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), alreadyUndone: Schema.mutableKey(Schema.Boolean), detail: Schema.mutableKey(Schema.String) })])
export type UndoResult = typeof UndoResult.Type

// TODO(port:A-FN): setDocTitle: it returns `postJson(`api/title`, { path, title, expected...`, which may be a Promise
/**
 * Replays the stored inverse of a patch. Single-use: a second undo of the
 * same patch id 404s, surfaced as `alreadyUndone`.
 */
/** Sets doc.json's title, the page H1. The folder name, and so the URL, stays. */
export async function setDocTitle(path: string, title: string, expectedHash: string): Promise<{ ok: true }> {
  assertWritable("Title change");
  return postJson(`api/title`, { path, title, expected_hash: expectedHash });
}

// TODO(port:A-FN): moveDoc: it returns `postJson(`api/move`, { fromPath, toPath })`, which may be a Promise
/** Moves/renames a bundle folder; the server rewrites inbound references. */
export async function moveDoc(
  fromPath: string,
  toPath: string,
): Promise<{ moved: string[]; rewrittenSources: string[]; failures: string[] }> {
  assertWritable("Move");
  return postJson(`api/move`, { fromPath, toPath });
}

// TODO(port:A-FN): undoPatch: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
export async function undoPatch(patchId: string): Promise<UndoResult> {
  assertWritable("Undo");
  try {
    await postJson(`api/undo`, { patch_id: patchId });
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        ok: false,
        alreadyUndone: error.status === 404,
        detail: error.status === 404 ? "Already undone." : error.message,
      };
    }
    throw error;
  }
}

