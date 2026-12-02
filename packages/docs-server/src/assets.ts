import { randomUUID } from "node:crypto";
import * as fsp from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { docsFs, isDocsPathRefusal, type DocsFs } from "@codecaine-ai/docs-index/safe-path";

import {
  ALLOWED_VIDEO_ASSET_EXT,
  MAX_ASSET_BYTES,
  MAX_VIDEO_ASSET_BYTES,
  inferAssetContentType,
  isUploadTempName,
  resolveAssetRootRelativePath,
} from "./confine";
import { normalizeBundlePath } from "./bundle";
import { Schema } from "effect"

// TODO(port:S-ALIAS) UploadBytes stays a TypeScript type: it uses the type Uint8Array, which has no Schema here.
/**
 * Doc-bundle asset upload/serve core. Uploads route by content-type —
 * image/* under `<bundle>/assets/images/`, everything else (including
 * application/pdf) under `<bundle>/assets/attachments/` — with filename
 * sanitization, collision auto-uniquify, and byte-size caps enforced on the
 * ACTUAL bytes (caller-supplied size metadata is never trusted past the read).
 * Every filesystem access goes through the docs-root chokepoint
 * (@codecaine-ai/docs-index/safe-path): the target folder and the final file
 * are preflighted at their canonical locations (inside the served root,
 * outside every governing excluded path) before the first write, and checked
 * again at the write.
 */

/** The bytes of one upload: a buffer already read, or a stream read to disk chunk by chunk. */
type UploadBytes = Uint8Array | ReadableStream<Uint8Array>;
const WriteFailure = Schema.Struct({
  ok: Schema.mutableKey(Schema.Literal(false)),
  status: Schema.mutableKey(Schema.Number),
  detail: Schema.mutableKey(Schema.String)
})
type WriteFailure = typeof WriteFailure.Type

/** Thrown inside the stream copy when the bytes pass the cap. */
class AssetTooLargeError extends Error {}

// TODO(port:A-FN): writeTemp: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Writes `bytes` to `tempCanonical`, refusing past `maxBytes`. Returns the byte count. */
async function writeTemp(tempCanonical: string, bytes: UploadBytes, maxBytes: number): Promise<number> {
  if (bytes instanceof Uint8Array) {
    if (bytes.byteLength > maxBytes) throw new AssetTooLargeError();
    await fsp.writeFile(tempCanonical, bytes, { flag: "wx" });
    return bytes.byteLength;
  }
  const handle = await fsp.open(tempCanonical, "wx");
  let size = 0;
  try {
    const reader = bytes.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new AssetTooLargeError();
        // write() can take fewer bytes than asked (a disk or file-size limit): loop until the chunk is on disk,
        // so a short write fails instead of publishing a truncated asset.
        for (let offset = 0; offset < value.byteLength; ) {
          const { bytesWritten } = await handle.write(value, offset, value.byteLength - offset);
          if (bytesWritten <= 0) throw new Error(`asset upload: the disk took no bytes at offset ${size - value.byteLength + offset}`);
          offset += bytesWritten;
        }
      }
    } finally {
      reader.releaseLock();
    }
    const onDisk = (await handle.stat()).size;
    if (onDisk !== size) throw new Error(`asset upload: ${onDisk} of ${size} bytes reached the disk`);
  } finally {
    await handle.close();
  }
  return size;
}

// TODO(port:A-FN): writeUploadedAsset: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/**
 * Creates `targetDirAbs`, picks a free name and writes the bytes, refusing
 * before any change when the chokepoint refuses the folder or the file.
 * The bytes go to a temp file in the same folder, which is renamed into
 * place, so a reader never sees a partial asset. A failed write, an
 * over-cap stream included, removes the temp file.
 */
async function writeUploadedAsset(
  fs: DocsFs,
  targetDirAbs: string,
  sanitizedName: string,
  bytes: UploadBytes,
  maxBytes: number,
  tooLarge: string,
): Promise<{ ok: true; finalName: string; size: number } | WriteFailure> {
  const folder = fs.preflight([{ path: targetDirAbs, intent: "mkdir" }]);
  if (!folder.ok) return { ok: false, status: folder.status, detail: folder.detail };
  const taken = (candidate: string) => fs.existsSync(join(targetDirAbs, candidate));
  const firstName = uniquifyAssetFilename(sanitizedName, taken);
  const tempAbs = join(targetDirAbs, `${firstName}.tmp-${randomUUID()}`);
  const file = fs.preflight([
    { path: join(targetDirAbs, firstName), intent: "write" },
    { path: tempAbs, intent: "write" },
  ]);
  if (!file.ok) return { ok: false, status: file.status, detail: file.detail };
  let tempCanonical: string | undefined;
  try {
    await fs.mkdir(targetDirAbs, { recursive: true });
    await sweepStaleUploadTemps(fs, targetDirAbs);
    tempCanonical = fs.guard(tempAbs, "write").canonical;
    const size = await writeTemp(tempCanonical, bytes, maxBytes);
    // Another upload can take the name while the bytes stream, so pick again right before the rename.
    const finalName = uniquifyAssetFilename(sanitizedName, taken);
    await fs.rename(tempAbs, join(targetDirAbs, finalName));
    return { ok: true, finalName, size };
  } catch (error) {
    if (tempCanonical) await fsp.unlink(tempCanonical).catch(() => undefined);
    if (error instanceof AssetTooLargeError) return { ok: false, status: 413, detail: tooLarge };
    if (isDocsPathRefusal(error)) return { ok: false, status: error.status, detail: error.message };
    throw error;
  }
}

/** A temp older than this belongs to no live upload: the longest upload streams 64 MiB. */
export const STALE_UPLOAD_TEMP_MS = 15 * 60 * 1000;

// TODO(port:A-FN): sweepStaleUploadTemps: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/**
 * Removes upload temps older than STALE_UPLOAD_TEMP_MS from `dirAbs`. A failed upload removes its own temp, but when
 * the page moves while the bytes stream, the temp moves with the bundle and the upload can no longer find it. The
 * next upload into that folder removes it here.
 */
async function sweepStaleUploadTemps(fs: DocsFs, dirAbs: string, now = Date.now()): Promise<void> {
  const names = await fsp.readdir(fs.guard(dirAbs, "read").canonical).catch(() => [] as string[]);
  for (const name of names) {
    if (!isUploadTempName(name)) continue;
    try {
      const abs = fs.guard(join(dirAbs, name), "write").canonical;
      const info = await fsp.lstat(abs);
      if (info.isFile() && now - info.mtimeMs > STALE_UPLOAD_TEMP_MS) await fsp.unlink(abs);
    } catch {
      // The sweep is cleanup only: a refused or vanished temp never fails the upload.
    }
  }
}

// TODO(port:A-FN): uploadBytes: it returns `typeof file.stream === "function" ? file.stre...`, which may be a Promise
/** The bytes of an upload input: its stream when it has one, else its buffer. */
async function uploadBytes(file: UploadDocAssetInput["file"]): Promise<UploadBytes> {
  return typeof file.stream === "function" ? file.stream() : new Uint8Array(await file.arrayBuffer());
}

/**
 * Sanitizes an uploaded filename for safe on-disk storage: strips any path
 * separators and leading dots (no traversal, no dotfiles), collapses
 * disallowed characters to `-`, and preserves the original extension. Falls
 * back to a generic name if sanitization would otherwise produce an empty
 * stem.
 */
export function sanitizeAssetFilename(name: string): string {
  const base = basename(name.replaceAll("\\", "/")).replace(/^\.+/, "");
  const ext = extname(base).toLowerCase();
  const stemRaw = ext ? base.slice(0, -ext.length) : base;
  const stem = stemRaw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
  const safeStem = stem || "asset";
  const safeExt = /^\.[A-Za-z0-9]{1,10}$/.test(ext) ? ext : "";
  return `${safeStem}${safeExt}`;
}

/**
 * Auto-uniquifies a filename against a set of already-taken names by
 * appending a numeric suffix before the extension (`name-2.png`,
 * `name-3.png`, ...) — chosen over rejecting with 409 because re-uploading
 * the "same-named" asset (e.g. a re-exported screenshot) is a common,
 * benign flow.
 */
export function uniquifyAssetFilename(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) return name;
  const ext = extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  let counter = 2;
  let candidate = `${stem}-${counter}${ext}`;
  while (taken(candidate)) {
    counter += 1;
    candidate = `${stem}-${counter}${ext}`;
  }
  return candidate;
}

export type UploadDocAssetInput = {
  /** `size` is the declared size. `stream`, when set, streams the bytes to disk; else `arrayBuffer` reads them. */
  file: {
    name: string;
    type: string;
    size: number;
    arrayBuffer: () => Promise<ArrayBuffer>;
    stream?: () => ReadableStream<Uint8Array>;
  };
  bundlePath: string;
  kind?: string;
};

export const UploadDocAssetResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)), response: Schema.mutableKey(Schema.Struct({ src: Schema.mutableKey(Schema.String), path: Schema.mutableKey(Schema.String), document_path: Schema.mutableKey(Schema.String), content_type: Schema.mutableKey(Schema.String), size: Schema.mutableKey(Schema.Number), filename: Schema.mutableKey(Schema.String) })) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) })])
export type UploadDocAssetResult = typeof UploadDocAssetResult.Type

// TODO(port:A-FN): uploadDocAsset: it awaits inside the operand of another await
/** Uploads an asset into a doc bundle's assets folder (see module doc). */
export async function uploadDocAsset(
  docsRoot: string,
  input: UploadDocAssetInput,
): Promise<UploadDocAssetResult> {
  const bundleJsonAbs = resolveDocBundleJsonPath(docsRoot, input.bundlePath);
  if (!bundleJsonAbs) {
    return { ok: false, status: 400, detail: `Invalid bundle path: ${input.bundlePath}` };
  }
  const fs = docsFs(docsRoot);
  if (!(await fs.exists(bundleJsonAbs))) {
    return { ok: false, status: 404, detail: `Doc bundle not found: ${input.bundlePath}` };
  }
  const { file } = input;
  if (file.size > MAX_ASSET_BYTES) {
    return {
      ok: false,
      status: 413,
      detail: `Asset exceeds size cap of ${MAX_ASSET_BYTES} bytes: ${file.name}`,
    };
  }
  const contentType = (input.kind && input.kind.trim()) || file.type || "application/octet-stream";
  const subfolder = contentType.startsWith("image/") ? "assets/images" : "assets/attachments";
  const bundleDirAbs = dirname(bundleJsonAbs);
  const targetDirAbs = join(bundleDirAbs, subfolder);
  const sanitizedName = sanitizeAssetFilename(file.name || "asset");
  // The cap applies to the ACTUAL bytes as they are written: `file.size` is
  // caller-supplied metadata and may under-report; never trust it past the read.
  // Excluded folders, and folders a symbolic link carries out of the root, never receive an asset.
  const written = await writeUploadedAsset(
    fs, targetDirAbs, sanitizedName, await uploadBytes(file), MAX_ASSET_BYTES,
    `Asset exceeds size cap of ${MAX_ASSET_BYTES} bytes: ${file.name}`,
  );
  if (!written.ok) return written;
  const { finalName } = written;
  const bundlePath = normalizeBundlePath(input.bundlePath);
  const assetRelPath = bundlePath
    ? `${bundlePath}/${subfolder}/${finalName}`
    : `${subfolder}/${finalName}`;
  return {
    ok: true,
    response: {
      src: `./${subfolder}/${finalName}`,
      path: assetRelPath,
      document_path: `docs/${assetRelPath}`,
      content_type: contentType,
      size: written.size,
      filename: finalName,
    },
  };
}

export const UploadDocVideoAssetResult = UploadDocAssetResult
export type UploadDocVideoAssetResult = typeof UploadDocVideoAssetResult.Type

// TODO(port:A-FN): uploadDocVideoAsset: it awaits inside the operand of another await
/**
 * Uploads a VIDEO asset into a doc bundle's `assets/videos/` folder — the
 * strict sibling of `uploadDocAsset` backing the editor's drop-a-video-file
 * flow. Differences from the generic route, all deliberate:
 *
 * - allowlist enforcement instead of routing-by-type: the extension must be
 *   one of ALLOWED_VIDEO_ASSET_EXT and any declared content type must be
 *   `video/*` (or the browsers' opaque `application/octet-stream` fallback),
 *   else 415 — a video slot must never accept arbitrary bytes-as-.txt;
 * - the RAW filename is rejected (400) on null bytes / path separators /
 *   leading-dot-dot shapes rather than silently sanitized — browser `File`
 *   names never contain them, so their presence is an attack, not a typo;
 * - MAX_VIDEO_ASSET_BYTES (64MB) cap, enforced on declared size AND the
 *   actual bytes (413 over), since screen recordings routinely exceed the
 *   generic 20MB asset cap.
 *
 * Returns the same wire shape as the generic upload; `src` is the
 * bundle-relative `./assets/videos/<name>` a `video` block's props carry.
 */
export async function uploadDocVideoAsset(
  docsRoot: string,
  input: UploadDocAssetInput,
): Promise<UploadDocVideoAssetResult> {
  const bundleJsonAbs = resolveDocBundleJsonPath(docsRoot, input.bundlePath);
  if (!bundleJsonAbs) {
    return { ok: false, status: 400, detail: `Invalid bundle path: ${input.bundlePath}` };
  }
  const fs = docsFs(docsRoot);
  if (!(await fs.exists(bundleJsonAbs))) {
    return { ok: false, status: 404, detail: `Doc bundle not found: ${input.bundlePath}` };
  }
  const { file } = input;
  const rawName = file.name || "";
  if (rawName.includes("\0") || /[\\/]/.test(rawName) || rawName.startsWith("..")) {
    return { ok: false, status: 400, detail: `Invalid video filename: ${JSON.stringify(rawName)}` };
  }
  const ext = extname(rawName).toLowerCase();
  if (!ALLOWED_VIDEO_ASSET_EXT.has(ext)) {
    return {
      ok: false,
      status: 415,
      detail: `Unsupported video extension (allowed: ${[...ALLOWED_VIDEO_ASSET_EXT].join(", ")}): ${rawName}`,
    };
  }
  const declaredType = (input.kind && input.kind.trim()) || file.type || "";
  const declaredEssence = declaredType.split(";")[0]!.trim().toLowerCase();
  if (declaredEssence && declaredEssence !== "application/octet-stream" && !declaredEssence.startsWith("video/")) {
    return { ok: false, status: 415, detail: `Unsupported video content type: ${declaredType}` };
  }
  if (file.size > MAX_VIDEO_ASSET_BYTES) {
    return {
      ok: false,
      status: 413,
      detail: `Video exceeds size cap of ${MAX_VIDEO_ASSET_BYTES} bytes: ${rawName}`,
    };
  }
  const subfolder = "assets/videos";
  const bundleDirAbs = dirname(bundleJsonAbs);
  const targetDirAbs = join(bundleDirAbs, subfolder);
  const sanitizedName = sanitizeAssetFilename(rawName);
  // The cap applies to the ACTUAL bytes as they are written — `file.size` is caller metadata.
  // Excluded folders, and folders a symbolic link carries out of the root, never receive an asset.
  const written = await writeUploadedAsset(
    fs, targetDirAbs, sanitizedName, await uploadBytes(file), MAX_VIDEO_ASSET_BYTES,
    `Video exceeds size cap of ${MAX_VIDEO_ASSET_BYTES} bytes: ${rawName}`,
  );
  if (!written.ok) return written;
  const { finalName } = written;
  const bundlePath = normalizeBundlePath(input.bundlePath);
  const assetRelPath = bundlePath
    ? `${bundlePath}/${subfolder}/${finalName}`
    : `${subfolder}/${finalName}`;
  return {
    ok: true,
    response: {
      src: `./${subfolder}/${finalName}`,
      path: assetRelPath,
      document_path: `docs/${assetRelPath}`,
      // An opaque octet-stream declaration says nothing; report the extension type.
      content_type: declaredEssence.startsWith("video/") ? declaredType : inferAssetContentType(finalName),
      size: written.size,
      filename: finalName,
    },
  };
}

export const ReadDocAssetResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)), assetAbs: Schema.mutableKey(Schema.String), contentType: Schema.mutableKey(Schema.String) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) })])
export type ReadDocAssetResult = typeof ReadDocAssetResult.Type

// TODO(port:A-FN): readDocAsset: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/**
 * Resolves + validates a docs-ROOT-relative asset path for serving.
 * Rechecks the matching upload cap on read. Video uploads allow larger
 * files than images and attachments, so reads must use the same limit.
 */
export async function readDocAsset(docsRoot: string, path: string): Promise<ReadDocAssetResult> {
  // An upload temp holds partial bytes: it is never an asset, even after a page move carried it along.
  if (isUploadTempName(path)) return { ok: false, status: 404, detail: `Asset not found: ${path}` };
  const assetAbs = resolveAssetRootRelativePath(docsRoot, path);
  if (!assetAbs) {
    return { ok: false, status: 400, detail: `Invalid asset path: ${path}` };
  }
  let st;
  try {
    st = await docsFs(docsRoot).stat(assetAbs);
  } catch {
    return { ok: false, status: 404, detail: `Asset not found: ${path}` };
  }
  if (!st.isFile()) {
    return { ok: false, status: 404, detail: `Asset path is not a file: ${path}` };
  }
  const maxBytes = ALLOWED_VIDEO_ASSET_EXT.has(extname(assetAbs).toLowerCase())
    ? MAX_VIDEO_ASSET_BYTES : MAX_ASSET_BYTES;
  if (st.size > maxBytes) {
    return { ok: false, status: 413, detail: `Asset exceeds size cap: ${path}` };
  }
  return { ok: true, assetAbs, contentType: inferAssetContentType(assetAbs) };
}
