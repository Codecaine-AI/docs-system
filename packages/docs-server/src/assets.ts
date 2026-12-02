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
import { Data, Effect, Schema } from "effect"
import { FsError, runFsPromise, tryFs, trySyncFs } from "./fs-effect";

// Port note (S-ALIAS): UploadBytes stays a TypeScript type: it uses the type Uint8Array, which has no Schema here.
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

/** The bytes passed the cap while they were written. */
class AssetTooLarge extends Data.TaggedError("AssetTooLarge")<{}> {}

/** The disk took fewer bytes than the upload sent. */
class AssetShortWrite extends Data.TaggedError("AssetShortWrite")<{ readonly message: string }> {}

/** Reads `bytes` chunk by chunk into `handle`, refusing past `maxBytes`. Returns the byte count. */
const copyStream = Effect.fn("copyStream")(function* (
  handle: fsp.FileHandle,
  bytes: ReadableStream<Uint8Array>,
  maxBytes: number,
) {
  let size = 0;
  yield* Effect.acquireUseRelease(
    Effect.sync(() => bytes.getReader()),
    (reader) =>
      Effect.gen(function* () {
        for (;;) {
          const { done, value } = yield* tryFs(() => reader.read());
          if (done) break;
          size += value.byteLength;
          if (size > maxBytes) return yield* new AssetTooLarge();
          // write() can take fewer bytes than asked (a disk or file-size limit): loop until the chunk is on disk,
          // so a short write fails instead of publishing a truncated asset.
          for (let offset = 0; offset < value.byteLength; ) {
            const { bytesWritten } = yield* tryFs(() => handle.write(value, offset, value.byteLength - offset));
            if (bytesWritten <= 0) {
              return yield* new AssetShortWrite({
                message: `asset upload: the disk took no bytes at offset ${size - value.byteLength + offset}`,
              });
            }
            offset += bytesWritten;
          }
        }
      }),
    (reader) => Effect.sync(() => reader.releaseLock()),
  );
  const onDisk = (yield* tryFs(() => handle.stat())).size;
  if (onDisk !== size) {
    return yield* new AssetShortWrite({ message: `asset upload: ${onDisk} of ${size} bytes reached the disk` });
  }
  return size;
});

/** Writes `bytes` to `tempCanonical`, refusing past `maxBytes`. Returns the byte count. */
const writeTemp = Effect.fn("writeTemp")(function* (tempCanonical: string, bytes: UploadBytes, maxBytes: number) {
  if (bytes instanceof Uint8Array) {
    if (bytes.byteLength > maxBytes) return yield* new AssetTooLarge();
    yield* tryFs(() => fsp.writeFile(tempCanonical, bytes, { flag: "wx" }));
    return bytes.byteLength;
  }
  return yield* Effect.acquireUseRelease(
    tryFs(() => fsp.open(tempCanonical, "wx")),
    (handle) => copyStream(handle, bytes, maxBytes),
    // A failed close fails the write, as the old `finally` did.
    (handle) => tryFs(() => handle.close()),
  );
});

/**
 * Creates `targetDirAbs`, picks a free name and writes the bytes, refusing
 * before any change when the chokepoint refuses the folder or the file.
 * The bytes go to a temp file in the same folder, which is renamed into
 * place, so a reader never sees a partial asset. A failed write, an
 * over-cap stream included, removes the temp file.
 */
const writeUploadedAsset = Effect.fn("writeUploadedAsset")(function* (
  fs: DocsFs,
  targetDirAbs: string,
  sanitizedName: string,
  bytes: UploadBytes,
  maxBytes: number,
  tooLarge: string,
) {
  const folder = fs.preflight([{ path: targetDirAbs, intent: "mkdir" }]);
  if (!folder.ok) return failure(folder.status, folder.detail);
  const taken = (candidate: string) => fs.existsSync(join(targetDirAbs, candidate));
  const firstName = uniquifyAssetFilename(sanitizedName, taken);
  const tempAbs = join(targetDirAbs, `${firstName}.tmp-${randomUUID()}`);
  const file = fs.preflight([
    { path: join(targetDirAbs, firstName), intent: "write" },
    { path: tempAbs, intent: "write" },
  ]);
  if (!file.ok) return failure(file.status, file.detail);
  let tempCanonical: string | undefined;
  const written = Effect.gen(function* () {
    yield* tryFs(() => fs.mkdir(targetDirAbs, { recursive: true }));
    yield* tryFs(() => sweepStaleUploadTemps(fs, targetDirAbs));
    const temp = (yield* trySyncFs(() => fs.guard(tempAbs, "write"))).canonical;
    tempCanonical = temp;
    const size = yield* writeTemp(temp, bytes, maxBytes);
    // Another upload can take the name while the bytes stream, so pick again right before the rename.
    const finalName = uniquifyAssetFilename(sanitizedName, taken);
    yield* tryFs(() => fs.rename(tempAbs, join(targetDirAbs, finalName)));
    const done: { ok: true; finalName: string; size: number } = { ok: true, finalName, size };
    return done;
  });
  return yield* written.pipe(
    Effect.onError(() => {
      const temp = tempCanonical;
      return temp ? Effect.ignore(tryFs(() => fsp.unlink(temp))) : Effect.void;
    }),
    Effect.catchTag("AssetTooLarge", () => Effect.succeed(failure(413, tooLarge))),
    Effect.catchTag("FsError", (error) =>
      isDocsPathRefusal(error.cause) ? Effect.succeed(failure(error.cause.status, error.cause.message)) : Effect.fail(error),
    ),
  );
});

function failure(status: number, detail: string): WriteFailure {
  return { ok: false, status, detail };
}

/** A temp older than this belongs to no live upload: the longest upload streams 64 MiB. */
export const STALE_UPLOAD_TEMP_MS = 15 * 60 * 1000;

// Stays async: cleanup only; it never fails.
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

// Stays async: the caller's arrayBuffer() is a Promise; its rejection passes through unchanged.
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

/** Uploads an asset into a doc bundle's assets folder (see module doc). */
// Stays async: a route handler; every expected failure is a returned result, and writeUploadedAsset runs once here.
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
  const written = await runFsPromise(writeUploadedAsset(
    fs, targetDirAbs, sanitizedName, await uploadBytes(file), MAX_ASSET_BYTES,
    `Asset exceeds size cap of ${MAX_ASSET_BYTES} bytes: ${file.name}`,
  ));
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
// Stays async: a route handler; every expected failure is a returned result, and writeUploadedAsset runs once here.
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
  const written = await runFsPromise(writeUploadedAsset(
    fs, targetDirAbs, sanitizedName, await uploadBytes(file), MAX_VIDEO_ASSET_BYTES,
    `Video exceeds size cap of ${MAX_VIDEO_ASSET_BYTES} bytes: ${rawName}`,
  ));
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

// Stays async: it never fails; every failure is a returned result.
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
