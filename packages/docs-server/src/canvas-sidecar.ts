import { join, resolve, sep } from "node:path";

import { isExcludedOnDiskUnderDocsRoot, isSafeRelativePath } from "@codecaine-ai/docs-index/paths";
import { docsFs, isDocsPathRefusal } from "@codecaine-ai/docs-index/safe-path";

import {
  MAX_CANVAS_FILE_BYTES,
  MAX_DOC_FILE_BYTES,
  inferDocsFormat,
  isAllowedDocsFilePath,
  isCanonicalTargetExcluded,
  isSafeCanvasMdxId,
  resolveCanvasSidecarRelativePath,
  resolveCanvasSidecarRootRelativePath,
  type DocsFormat,
} from "./confine";
import { isDocHistoryWriteError, recordDocFileVersion } from "./doc-history";
import { withPathLock } from "./path-mutex";
import { createContentHash } from "./content-hash";
import { draftLockStore, DraftLockInfo } from "./draft-locks";
import { indexCanvasSourceBestEffort, reindexSourcesBestEffort } from "./backlinks-cache";
import { pageHashRequired } from "./doc-ops";
import { Effect, Schema } from "effect"
import { runFsPromise, tryFs } from "./fs-effect";

/** The refusal text of a sidecar or legacy page write with no hash under CODECAINE_DOCS_REQUIRE_HASH=1 (428). */
const ORIGINAL_HASH_REQUIRED =
  "This docs server requires the file hash: read the file and send its hash as original_hash.";
/** The 428 refusal of a write with no hash under CODECAINE_DOCS_REQUIRE_HASH=1, or null when the write may go on. */
export function hashRequiredRefusal(originalHash: string | undefined, currentHash: string) {
  if (originalHash || !pageHashRequired()) return null;
  return { ok: false as const, status: 428, detail: ORIGINAL_HASH_REQUIRED, current_hash: currentHash };
}

/**
 * Canvas sidecar mutation core — doc-relative save / create / delete, the
 * src-rooted (docs-root-relative) save external canvas editors use — plus
 * the `<Canvas .../>` MDX reference helpers the create/delete flows use to
 * keep a legacy `.mdx` doc's embed references in sync with its sidecars.
 * Every filesystem access goes through the docs-root chokepoint
 * (@codecaine-ai/docs-index/safe-path); mutations preflight every target they
 * change (the sidecar and, for MDX bookkeeping, the referencing doc) before
 * the first write.
 */

// ---------------------------------------------------------------------------
// Canvas payload structural check
// ---------------------------------------------------------------------------

/**
 * Light structural check on a canvas sidecar payload before it is persisted
 * or served (full schema validation happens via
 * `validateInteractiveCanvasDocument` in the typed canvas tools).
 */
export function validateCanvasPayload(value: unknown): { ok: true } | { ok: false; detail: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, detail: "Canvas payload must be an object" };
  }
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1) {
    return { ok: false, detail: "Canvas schemaVersion must be 1" };
  }
  if (typeof record.id !== "string" || !record.id.trim()) {
    return { ok: false, detail: "Canvas id is required" };
  }
  if (record.mode !== "diagram") {
    return { ok: false, detail: "Canvas mode must be diagram" };
  }
  if (!Array.isArray(record.objects) || !Array.isArray(record.connections)) {
    return { ok: false, detail: "Canvas objects and connections must be arrays" };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Canvas sidecar listing (GET /api/canvases)
// ---------------------------------------------------------------------------

export const CanvasSidecarListEntry = Schema.Struct({
  /** Docs-root-relative sidecar path — the `src` GET /api/canvas accepts. */
  src: Schema.mutableKey(Schema.String),
  /** Same value as `src`; matches the `canvas_path` GET /api/canvas returns. */
  canvas_path: Schema.mutableKey(Schema.String),
  /** Canvas `id` from the sidecar JSON, or null when unreadable/unparsable. */
  id: Schema.mutableKey(Schema.NullOr(Schema.String)),
  /** Canvas `title` from the sidecar JSON, or null when absent/unparsable. */
  title: Schema.mutableKey(Schema.NullOr(Schema.String)),
  /** Sidecar file mtime as an ISO-8601 string. */
  updated_at: Schema.mutableKey(Schema.String)
})
export type CanvasSidecarListEntry = typeof CanvasSidecarListEntry.Type

// Stays async: it never fails; an unreadable folder or file is skipped or listed with null id/title.
/**
 * Read-only recursive scan of `docsRoot` for `*.canvas.json` sidecars — the
 * inventory behind `GET /api/canvases` (external canvas editors list the
 * repo's canvases through this). Only paths that
 * `resolveCanvasSidecarRootRelativePath` accepts are listed (i.e. sidecars a
 * `GET /api/canvas?src=` read can actually address); unparsable or oversized
 * sidecar JSON still lists, with null `id`/`title`. Dot-directories,
 * node_modules and excluded paths are skipped, matching the docs tree walker.
 */
export async function listCanvasSidecars(docsRoot: string): Promise<CanvasSidecarListEntry[]> {
  const entries: CanvasSidecarListEntry[] = [];
  const fs = docsFs(docsRoot);

  // Stays async: the recursive step of listCanvasSidecars; it never fails.
  async function walk(relPath: string): Promise<void> {
    let dirEntries;
    try {
      // Excluded entries (lexically or at their canonical location) are never listed.
      dirEntries = await fs.readdirEntries(relPath);
    } catch {
      return;
    }
    for (const entry of dirEntries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const childRel = relPath ? `${relPath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(childRel);
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".canvas.json")) continue;
      const canvasRelPath = resolveCanvasSidecarRootRelativePath(docsRoot, childRel);
      if (!canvasRelPath) continue;
      let st;
      try {
        st = await fs.stat(canvasRelPath);
      } catch {
        continue;
      }
      let id: string | null = null;
      let title: string | null = null;
      if (st.size <= MAX_CANVAS_FILE_BYTES) {
        try {
          const parsed = JSON.parse(
            await fs.readFile(canvasRelPath, "utf8"),
          ) as Record<string, unknown>;
          if (typeof parsed.id === "string") id = parsed.id;
          if (typeof parsed.title === "string") title = parsed.title;
        } catch {
          // Unparsable sidecars still list (null id/title) so editors can
          // surface — rather than silently hide — broken files.
        }
      }
      entries.push({
        src: canvasRelPath,
        canvas_path: canvasRelPath,
        id,
        title,
        updated_at: st.mtime.toISOString(),
      });
    }
  }

  await walk("");
  entries.sort((a, b) => a.canvas_path.localeCompare(b.canvas_path));
  return entries;
}

// ---------------------------------------------------------------------------
// MDX <Canvas /> reference helpers
// ---------------------------------------------------------------------------

function ensureTrailingNewline(content: string): string {
  return content.endsWith("\n") ? content : `${content}\n`;
}

export function canvasMdxReference(canvasId: string, src: string): string {
  return `<Canvas id="${canvasId}" src="${src}" />`;
}

export const CanvasReferenceInsertPosition = Schema.Struct({
  source_range: Schema.mutableKey(Schema.optionalKey(Schema.Struct({ start_offset: Schema.mutableKey(Schema.Number), end_offset: Schema.mutableKey(Schema.Number) }))),
  text_quote: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type CanvasReferenceInsertPosition = typeof CanvasReferenceInsertPosition.Type

function findCanvasReferenceInsertOffset(
  content: string,
  insertAfter?: CanvasReferenceInsertPosition | null,
): number | null {
  const range = insertAfter?.source_range;
  if (
    range &&
    Number.isInteger(range.start_offset) &&
    Number.isInteger(range.end_offset) &&
    range.start_offset >= 0 &&
    range.end_offset >= range.start_offset &&
    range.end_offset <= content.length
  ) {
    return range.end_offset;
  }

  const quote = insertAfter?.text_quote?.trim();
  if (quote) {
    const quoteIndex = content.indexOf(quote);
    if (quoteIndex >= 0) return quoteIndex + quote.length;
  }

  return null;
}

function insertReferenceAfterOffset(
  content: string,
  reference: string,
  offset: number | null,
): string {
  if (offset === null) {
    const withTrailingNewline = ensureTrailingNewline(content);
    return `${withTrailingNewline}\n${reference}\n`;
  }

  const nextLineBreak = content.indexOf("\n", offset);
  const insertAt = nextLineBreak >= 0 ? nextLineBreak + 1 : content.length;
  const before = content.slice(0, insertAt).replace(/[ \t]+$/g, "");
  const after = content.slice(insertAt);
  const beforeSeparator =
    before.length === 0 ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";

  if (!after) return `${before}${beforeSeparator}${reference}\n`;

  return `${before}${beforeSeparator}${reference}\n\n${after.replace(/^\n+/, "")}`;
}

export function insertCanvasReferenceIntoContent(
  content: string,
  canvasId: string,
  src: string,
  insertAfter?: CanvasReferenceInsertPosition | null,
): string {
  const reference = canvasMdxReference(canvasId, src);
  const withTrailingNewline = ensureTrailingNewline(content);
  if (withTrailingNewline.includes(reference)) return withTrailingNewline;
  const insertOffset = findCanvasReferenceInsertOffset(withTrailingNewline, insertAfter);
  return insertReferenceAfterOffset(withTrailingNewline, reference, insertOffset);
}

export function appendCanvasReferenceToContent(
  content: string,
  canvasId: string,
  src: string,
): string {
  return insertCanvasReferenceIntoContent(content, canvasId, src);
}

export function removeCanvasReferenceFromContent(
  content: string,
  canvasId: string,
  src: string,
): string {
  const reference = canvasMdxReference(canvasId, src);
  const lines = content.split(/\r?\n/);
  const nextLines = lines.filter((line) => line.trim() !== reference);
  return nextLines.join("\n").replace(/\n{3,}/g, "\n\n");
}

// ---------------------------------------------------------------------------
// Docs source-file + doc-relative sidecar loading
// ---------------------------------------------------------------------------

// Port note (S-STRUCT): DocsSourceFileLoadResult stays a TypeScript type: it uses the imported type DocsFormat.
export type DocsSourceFileLoadResult = {
  docsRoot: string;
  fileAbs: string;
  content: string;
  contentHash: string;
  format: DocsFormat;
};

export const DocsSourceFileLoadError = Schema.Struct({
  error: Schema.mutableKey(Schema.Struct({ status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) }))
})
export type DocsSourceFileLoadError = typeof DocsSourceFileLoadError.Type

// Stays async: expected failures are a returned { error } result; a failed read after a good stat rejects unchanged.
/**
 * Loads a markdown/MDX docs source file confined under `docsRoot` (path
 * predicate + traversal guard + size cap).
 */
export async function loadDocsSourceFile(
  docsRoot: string,
  path: string,
): Promise<DocsSourceFileLoadResult | DocsSourceFileLoadError> {
  if (!isSafeRelativePath(path)) {
    return { error: { status: 400, detail: `Invalid docs path: ${path}` } };
  }
  if (!isAllowedDocsFilePath(path)) {
    return {
      error: { status: 400, detail: `Unsupported docs file extension: ${path}` },
    };
  }

  const fileAbs = join(docsRoot, path);
  const resolved = resolve(fileAbs);
  const docsRootResolved = resolve(docsRoot);
  if (resolved !== docsRootResolved && !resolved.startsWith(docsRootResolved + sep)) {
    return { error: { status: 400, detail: `Path escapes docs directory: ${path}` } };
  }
  // The project's excluded paths are not documents: never read, written or indexed.
  if (isExcludedOnDiskUnderDocsRoot(docsRoot, path)) {
    return { error: { status: 403, detail: `Path is excluded from this docs project: ${path}` } };
  }

  const fs = docsFs(docsRoot);
  let st;
  try {
    st = await fs.stat(fileAbs);
  } catch (error) {
    if (isDocsPathRefusal(error)) return { error: { status: error.status, detail: error.message } };
    return { error: { status: 404, detail: `Docs file not found: ${path}` } };
  }
  if (!st.isFile()) {
    return { error: { status: 404, detail: `Docs path is not a file: ${path}` } };
  }
  if (st.size > MAX_DOC_FILE_BYTES) {
    return { error: { status: 413, detail: `Docs file exceeds size cap: ${path}` } };
  }

  const content = await fs.readFile(fileAbs, "utf8");
  return {
    docsRoot,
    fileAbs,
    content,
    contentHash: createContentHash(content),
    format: inferDocsFormat(path),
  };
}

export const CanvasSidecarByDocPathLoadResult = Schema.Struct({
  docsRoot: Schema.mutableKey(Schema.String),
  docsRootResolved: Schema.mutableKey(Schema.String),
  docPath: Schema.mutableKey(Schema.String),
  docAbs: Schema.mutableKey(Schema.String),
  docContent: Schema.mutableKey(Schema.String),
  docContentHash: Schema.mutableKey(Schema.String),
  canvasRelPath: Schema.mutableKey(Schema.String),
  canvasAbs: Schema.mutableKey(Schema.String),
  canvasContent: Schema.mutableKey(Schema.String),
  canvasContentHash: Schema.mutableKey(Schema.String),
  canvas: Schema.mutableKey(Schema.Unknown)
})
export type CanvasSidecarByDocPathLoadResult = typeof CanvasSidecarByDocPathLoadResult.Type

export const CanvasSidecarByDocPathError = Schema.Struct({
  error: Schema.mutableKey(Schema.Struct({ status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) }))
})
export type CanvasSidecarByDocPathError = typeof CanvasSidecarByDocPathError.Type

// Stays async: it never fails; every failure is a returned { error } result.
/**
 * Loads a canvas sidecar resolved RELATIVE TO a referencing doc's own
 * directory (the legacy `.mdx` `<Canvas src>` embed form), together with the
 * referencing doc's content (needed for MDX-reference bookkeeping).
 */
export async function loadCanvasSidecarByDocPath(
  docsRoot: string,
  docPath: string,
  src: string,
): Promise<CanvasSidecarByDocPathLoadResult | CanvasSidecarByDocPathError> {
  const loaded = await loadDocsSourceFile(docsRoot, docPath);
  if ("error" in loaded) return loaded;
  const canvasRelPath = resolveCanvasSidecarRelativePath(docPath, src, docsRoot);
  if (!canvasRelPath) {
    return {
      error: {
        status: 400,
        detail: `Invalid canvas sidecar path for ${docPath}: ${src}`,
      },
    };
  }
  const canvasAbs = join(docsRoot, canvasRelPath);
  const resolved = resolve(canvasAbs);
  const docsRootResolved = resolve(docsRoot);
  if (resolved !== docsRootResolved && !resolved.startsWith(docsRootResolved + sep)) {
    return {
      error: { status: 400, detail: `Canvas path escapes docs directory: ${src}` },
    };
  }
  const fs = docsFs(docsRoot);
  let st;
  try {
    st = await fs.stat(canvasAbs);
  } catch (error) {
    if (isDocsPathRefusal(error)) return { error: { status: error.status, detail: error.message } };
    return { error: { status: 404, detail: `Canvas sidecar not found: ${src}` } };
  }
  if (!st.isFile()) {
    return { error: { status: 404, detail: `Canvas sidecar is not a file: ${src}` } };
  }
  if (st.size > MAX_CANVAS_FILE_BYTES) {
    return { error: { status: 413, detail: `Canvas sidecar exceeds size cap: ${src}` } };
  }
  const canvasContent = await fs.readFile(canvasAbs, "utf8");
  let canvas: unknown;
  try {
    canvas = JSON.parse(canvasContent);
  } catch {
    return { error: { status: 400, detail: `Canvas sidecar is invalid JSON: ${src}` } };
  }
  const payloadValidation = validateCanvasPayload(canvas);
  if (!payloadValidation.ok) {
    return { error: { status: 400, detail: payloadValidation.detail } };
  }
  return {
    docsRoot,
    docsRootResolved,
    docPath,
    docAbs: loaded.fileAbs,
    docContent: loaded.content,
    docContentHash: loaded.contentHash,
    canvasRelPath,
    canvasAbs,
    canvasContent,
    canvasContentHash: createContentHash(canvasContent),
    canvas,
  };
}

export const CanvasSidecarBySrcLoadResult = Schema.Struct({
  canvasRelPath: Schema.mutableKey(Schema.String),
  canvasAbs: Schema.mutableKey(Schema.String),
  canvasContent: Schema.mutableKey(Schema.String),
  canvasContentHash: Schema.mutableKey(Schema.String),
  canvas: Schema.mutableKey(Schema.Unknown)
})
export type CanvasSidecarBySrcLoadResult = typeof CanvasSidecarBySrcLoadResult.Type

export const CanvasSidecarBySrcError = Schema.Struct({
  error: Schema.mutableKey(Schema.Struct({ status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String) }))
})
export type CanvasSidecarBySrcError = typeof CanvasSidecarBySrcError.Type

// Stays async: it never fails; every failure is a returned { error } result.
/**
 * Loads a canvas sidecar addressed by a DOCS-ROOT-RELATIVE `src` (the form
 * `GET /api/canvas?src=` and `GET /api/canvases` speak) — no referencing doc
 * involved. Same confinement + validation ladder as the doc-relative loader:
 * bad path -> 400, missing -> 404, size cap -> 413, invalid JSON/payload -> 400.
 */
export async function loadCanvasSidecarBySrc(
  docsRoot: string,
  src: string,
): Promise<CanvasSidecarBySrcLoadResult | CanvasSidecarBySrcError> {
  const canvasRelPath = resolveCanvasSidecarRootRelativePath(docsRoot, src);
  if (!canvasRelPath) {
    return { error: { status: 400, detail: `Invalid canvas sidecar path: ${src}` } };
  }
  const canvasAbs = join(docsRoot, canvasRelPath);
  const fs = docsFs(docsRoot);
  let st;
  try {
    st = await fs.stat(canvasAbs);
  } catch (error) {
    if (isDocsPathRefusal(error)) return { error: { status: error.status, detail: error.message } };
    return { error: { status: 404, detail: `Canvas sidecar not found: ${src}` } };
  }
  if (!st.isFile()) {
    return { error: { status: 404, detail: `Canvas sidecar is not a file: ${src}` } };
  }
  if (st.size > MAX_CANVAS_FILE_BYTES) {
    return { error: { status: 413, detail: `Canvas sidecar exceeds size cap: ${src}` } };
  }
  const canvasContent = await fs.readFile(canvasAbs, "utf8");
  let canvas: unknown;
  try {
    canvas = JSON.parse(canvasContent);
  } catch {
    return { error: { status: 400, detail: `Canvas sidecar is invalid JSON: ${src}` } };
  }
  const payloadValidation = validateCanvasPayload(canvas);
  if (!payloadValidation.ok) {
    return { error: { status: 400, detail: payloadValidation.detail } };
  }
  return {
    canvasRelPath,
    canvasAbs,
    canvasContent,
    canvasContentHash: createContentHash(canvasContent),
    canvas,
  };
}

/** The wire shape the doc-relative canvas read/save routes use. */
export function canvasSidecarResponse(loaded: CanvasSidecarByDocPathLoadResult) {
  return {
    path: loaded.docPath,
    document_path: `docs/${loaded.docPath}`,
    canvas_path: loaded.canvasRelPath,
    canvas_document_path: `docs/${loaded.canvasRelPath}`,
    content_hash: loaded.canvasContentHash,
    canvas: loaded.canvas,
  };
}

// Stays async: refusals are a returned result; one atomic write whose I/O error rejects unchanged.
async function writeCanvasSidecarFile(
  docsRoot: string,
  canvasRelPath: string,
  canvasAbs: string,
  canvas: unknown,
): Promise<{ ok: true; content: string; content_hash: string } | { ok: false; status: number; detail: string }> {
  // The canonical target, too: a symlink must not lead a write into an excluded folder.
  if (await isCanonicalTargetExcluded(docsRoot, canvasRelPath)) {
    return { ok: false, status: 403, detail: `Path is excluded from this docs project: ${canvasRelPath}` };
  }
  const payloadValidation = validateCanvasPayload(canvas);
  if (!payloadValidation.ok) return { ok: false, status: 400, detail: payloadValidation.detail };
  const content = `${JSON.stringify(canvas, null, 2)}\n`;
  await docsFs(docsRoot).atomicWrite(canvasAbs, content);
  return { ok: true, content, content_hash: createContentHash(content) };
}

// ---------------------------------------------------------------------------
// Save / create / delete
// ---------------------------------------------------------------------------

/**
 * Records the page's version before a rewrite. A failed history write is a typed refusal (its own
 * status, a 500); null when the version is recorded. Any other failure rejects with its original error.
 */
function recordPageVersion(
  docsRoot: string,
  fileAbs: string,
  nextContent: string,
  previous: string,
): Promise<{ ok: false; status: number; detail: string } | null> {
  return runFsPromise(
    tryFs(() => recordDocFileVersion(docsRoot, fileAbs, nextContent, { previous })).pipe(
      Effect.as(null),
      Effect.catchTag("FsError", (error) =>
        isDocHistoryWriteError(error.cause)
          ? Effect.succeed({ ok: false as const, status: error.cause.status, detail: error.cause.message })
          : Effect.fail(error),
      ),
    ),
  );
}

export const CanvasSidecarWireResponse = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  document_path: Schema.mutableKey(Schema.String),
  canvas_path: Schema.mutableKey(Schema.String),
  canvas_document_path: Schema.mutableKey(Schema.String),
  content_hash: Schema.mutableKey(Schema.String),
  canvas: Schema.mutableKey(Schema.Unknown),
  mdx_content: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  mdx_content_hash: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type CanvasSidecarWireResponse = typeof CanvasSidecarWireResponse.Type

export const SaveCanvasSidecarInput = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  src: Schema.mutableKey(Schema.String),
  canvas: Schema.mutableKey(Schema.Unknown),
  originalHash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  sessionId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type SaveCanvasSidecarInput = typeof SaveCanvasSidecarInput.Type

// Port note (S-ALIAS): SaveCanvasSidecarResult stays a TypeScript type: it uses the imported type DraftLockInfo.
export type SaveCanvasSidecarResult =
  | { ok: true; response: CanvasSidecarWireResponse }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      original_hash?: string;
      held_by?: DraftLockInfo;
    };

/**
 * Whole-document save of an EXISTING doc-relative canvas sidecar with the
 * full mutation contract: hash precondition (409) -> draft-lock precondition
 * (423) -> validate -> atomic persist -> best-effort backlinks reindex. The
 * read-check-write sequence runs inside `withPathLock` keyed on the sidecar's
 * absolute path.
 */
// Stays async: a route handler; every expected failure is a returned result.
export async function saveCanvasSidecar(
  docsRoot: string,
  input: SaveCanvasSidecarInput,
): Promise<SaveCanvasSidecarResult> {
  // Resolve the sidecar's absolute path first (read-only) purely to get the
  // lock key — the actual read-check-write sequence below re-loads INSIDE
  // the lock so no writer can interleave between the hash check and write.
  const keyLookup = await loadCanvasSidecarByDocPath(docsRoot, input.docPath, input.src);
  if ("error" in keyLookup) {
    return { ok: false, status: keyLookup.error.status, detail: keyLookup.error.detail };
  }

  // Stays async: withPathLock (path-mutex.ts) takes a Promise callback; every refusal is a returned result.
  return withPathLock(keyLookup.canvasAbs, async (): Promise<SaveCanvasSidecarResult> => {
    const loaded = await loadCanvasSidecarByDocPath(docsRoot, input.docPath, input.src);
    if ("error" in loaded) {
      return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
    }
    const hashRequired = hashRequiredRefusal(input.originalHash, loaded.canvasContentHash);
    if (hashRequired) return hashRequired;
    if (input.originalHash && input.originalHash !== loaded.canvasContentHash) {
      return {
        ok: false,
        status: 409,
        detail: "Canvas sidecar is stale; reload before saving.",
        current_hash: loaded.canvasContentHash,
        original_hash: input.originalHash,
      };
    }
    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation(
      { kind: "canvas", path: loaded.canvasRelPath },
      input.sessionId,
    );
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }
    const written = await writeCanvasSidecarFile(docsRoot, loaded.canvasRelPath, loaded.canvasAbs, input.canvas);
    if (!written.ok) {
      return { ok: false, status: written.status, detail: written.detail };
    }
    void indexCanvasSourceBestEffort(docsRoot, loaded.canvasRelPath, input.canvas);
    return {
      ok: true,
      response: {
        path: loaded.docPath,
        document_path: `docs/${loaded.docPath}`,
        canvas_path: loaded.canvasRelPath,
        canvas_document_path: `docs/${loaded.canvasRelPath}`,
        content_hash: written.content_hash,
        canvas: input.canvas,
      },
    };
  });
}

export const SaveCanvasSidecarBySrcInput = Schema.Struct({
  src: Schema.mutableKey(Schema.String),
  canvas: Schema.mutableKey(Schema.Unknown),
  originalHash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  sessionId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type SaveCanvasSidecarBySrcInput = typeof SaveCanvasSidecarBySrcInput.Type

/**
 * Wire shape for src-rooted sidecar saves. Structurally the doc-relative
 * `CanvasSidecarWireResponse` minus the referencing doc: `path` and
 * `document_path` are EXPLICIT nulls (not omitted) so clients can branch on
 * one response type for both PUT forms.
 */
export const CanvasSidecarBySrcWireResponse = Schema.Struct({
  path: Schema.mutableKey(Schema.Null),
  document_path: Schema.mutableKey(Schema.Null),
  canvas_path: Schema.mutableKey(Schema.String),
  canvas_document_path: Schema.mutableKey(Schema.String),
  content_hash: Schema.mutableKey(Schema.String),
  canvas: Schema.mutableKey(Schema.Unknown)
})
export type CanvasSidecarBySrcWireResponse = typeof CanvasSidecarBySrcWireResponse.Type

// Port note (S-ALIAS): SaveCanvasSidecarBySrcResult stays a TypeScript type: it uses the imported type DraftLockInfo.
export type SaveCanvasSidecarBySrcResult =
  | { ok: true; response: CanvasSidecarBySrcWireResponse }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      original_hash?: string;
      held_by?: DraftLockInfo;
    };

/**
 * Whole-document save of an EXISTING canvas sidecar addressed by a
 * docs-root-relative `src` (the form Canvas Studio saves through after
 * listing via GET /api/canvases). Identical mutation contract to the
 * doc-relative `saveCanvasSidecar`: sidecar must exist (404), hash
 * precondition (409) -> draft-lock precondition (423) -> validate -> atomic
 * persist -> best-effort backlinks reindex, all inside `withPathLock` keyed
 * on the sidecar's absolute path.
 */
// Stays async: a route handler; every expected failure is a returned result.
export async function saveCanvasSidecarBySrc(
  docsRoot: string,
  input: SaveCanvasSidecarBySrcInput,
): Promise<SaveCanvasSidecarBySrcResult> {
  // Resolve the sidecar's absolute path first (read-only) purely to get the
  // lock key — the actual read-check-write sequence below re-loads INSIDE
  // the lock so no writer can interleave between the hash check and write.
  const keyLookup = await loadCanvasSidecarBySrc(docsRoot, input.src);
  if ("error" in keyLookup) {
    return { ok: false, status: keyLookup.error.status, detail: keyLookup.error.detail };
  }

  // Stays async: withPathLock (path-mutex.ts) takes a Promise callback; every refusal is a returned result.
  return withPathLock(keyLookup.canvasAbs, async (): Promise<SaveCanvasSidecarBySrcResult> => {
    const loaded = await loadCanvasSidecarBySrc(docsRoot, input.src);
    if ("error" in loaded) {
      return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
    }
    const hashRequired = hashRequiredRefusal(input.originalHash, loaded.canvasContentHash);
    if (hashRequired) return hashRequired;
    if (input.originalHash && input.originalHash !== loaded.canvasContentHash) {
      return {
        ok: false,
        status: 409,
        detail: "Canvas sidecar is stale; reload before saving.",
        current_hash: loaded.canvasContentHash,
        original_hash: input.originalHash,
      };
    }
    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation(
      { kind: "canvas", path: loaded.canvasRelPath },
      input.sessionId,
    );
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }
    const written = await writeCanvasSidecarFile(docsRoot, loaded.canvasRelPath, loaded.canvasAbs, input.canvas);
    if (!written.ok) {
      return { ok: false, status: written.status, detail: written.detail };
    }
    void indexCanvasSourceBestEffort(docsRoot, loaded.canvasRelPath, input.canvas);
    return {
      ok: true,
      response: {
        path: null,
        document_path: null,
        canvas_path: loaded.canvasRelPath,
        canvas_document_path: `docs/${loaded.canvasRelPath}`,
        content_hash: written.content_hash,
        canvas: input.canvas,
      },
    };
  });
}

export const CreateCanvasSidecarInput = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  src: Schema.mutableKey(Schema.String),
  canvas: Schema.mutableKey(Schema.Unknown),
  insertMdx: Schema.mutableKey(Schema.optionalKey(Schema.Boolean)),
  canvasId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  originalHash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  insertAfter: Schema.mutableKey(Schema.optionalKey(Schema.NullOr(CanvasReferenceInsertPosition))),
  sessionId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type CreateCanvasSidecarInput = typeof CreateCanvasSidecarInput.Type

// Port note (S-ALIAS): CreateCanvasSidecarResult stays a TypeScript type: it uses the imported type DraftLockInfo.
export type CreateCanvasSidecarResult =
  | { ok: true; response: CanvasSidecarWireResponse }
  | {
      ok: false;
      status: number;
      detail: string;
      current_hash?: string;
      original_hash?: string;
      held_by?: DraftLockInfo;
    };

/**
 * Creates a NEW doc-relative canvas sidecar (409 when it already exists),
 * optionally inserting a `<Canvas id src />` MDX reference into the
 * referencing doc. The exists-check + write runs inside the path lock so two
 * concurrent creates for the same new sidecar path can't both pass the
 * "does not exist yet" check.
 */
// Stays async: a route handler; every expected failure is a returned result.
export async function createCanvasSidecar(
  docsRoot: string,
  input: CreateCanvasSidecarInput,
): Promise<CreateCanvasSidecarResult> {
  const loadedDoc = await loadDocsSourceFile(docsRoot, input.docPath);
  if ("error" in loadedDoc) {
    return { ok: false, status: loadedDoc.error.status, detail: loadedDoc.error.detail };
  }
  if (input.originalHash && input.originalHash !== loadedDoc.contentHash) {
    return {
      ok: false,
      status: 409,
      detail: "Docs document is stale; reload before inserting a canvas.",
      current_hash: loadedDoc.contentHash,
      original_hash: input.originalHash,
    };
  }
  if (input.insertMdx && loadedDoc.format === "json") {
    return { ok: false, status: 400, detail: "Normalized documents use typed Canvas blocks, not MDX insertion." };
  }
  // Inserting the MDX reference rewrites the page, so it needs the page hash under CODECAINE_DOCS_REQUIRE_HASH=1.
  if (input.insertMdx) {
    const hashRequired = hashRequiredRefusal(input.originalHash, loadedDoc.contentHash);
    if (hashRequired) return hashRequired;
  }
  const canvasRelPath = resolveCanvasSidecarRelativePath(input.docPath, input.src, docsRoot);
  if (!canvasRelPath) {
    return {
      ok: false,
      status: 400,
      detail: `Invalid canvas sidecar path for ${input.docPath}: ${input.src}`,
    };
  }
  const canvasAbs = join(docsRoot, canvasRelPath);
  const resolved = resolve(canvasAbs);
  const docsRootResolved = resolve(docsRoot);
  if (resolved !== docsRootResolved && !resolved.startsWith(docsRootResolved + sep)) {
    return { ok: false, status: 400, detail: `Canvas path escapes docs directory: ${input.src}` };
  }

  // Stays async: withPathLock (path-mutex.ts) takes a Promise callback; every refusal is a returned result.
  return withPathLock(canvasAbs, async (): Promise<CreateCanvasSidecarResult> => {
    const fs = docsFs(docsRoot);
    // Every target this create changes, inside the lock and before the first write.
    const preflight = fs.preflight([
      { path: canvasAbs, intent: "write" },
      ...(input.insertMdx ? [{ path: loadedDoc.fileAbs, intent: "write" as const }] : []),
    ]);
    if (!preflight.ok) return { ok: false, status: preflight.status, detail: preflight.detail };
    let exists = false;
    try {
      exists = (await fs.stat(canvasAbs)).isFile();
    } catch {
      exists = false;
    }
    if (exists) {
      return { ok: false, status: 409, detail: `Canvas sidecar already exists: ${canvasRelPath}` };
    }
    const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation(
      { kind: "canvas", path: canvasRelPath },
      input.sessionId,
    );
    if (lockCheck.blocked) {
      return {
        ok: false,
        status: 423,
        detail: "Draft in progress — another session is editing this file.",
        held_by: lockCheck.heldBy,
      };
    }
    const insertCanvasId = input.insertMdx
      ? typeof input.canvasId === "string" && input.canvasId.trim()
        ? input.canvasId.trim()
        : (input.canvas as Record<string, unknown>).id
      : null;
    if (input.insertMdx) {
      if (typeof insertCanvasId !== "string" || !isSafeCanvasMdxId(insertCanvasId)) {
        return { ok: false, status: 400, detail: "Canvas MDX id is invalid" };
      }
    }
    const written = await writeCanvasSidecarFile(docsRoot, canvasRelPath, canvasAbs, input.canvas);
    if (!written.ok) {
      return { ok: false, status: written.status, detail: written.detail };
    }
    void indexCanvasSourceBestEffort(docsRoot, canvasRelPath, input.canvas);
    const response: CanvasSidecarWireResponse = {
      path: input.docPath,
      document_path: `docs/${input.docPath}`,
      canvas_path: canvasRelPath,
      canvas_document_path: `docs/${canvasRelPath}`,
      content_hash: written.content_hash,
      canvas: input.canvas,
    };
    if (input.insertMdx) {
      const nextContent = insertCanvasReferenceIntoContent(
        loadedDoc.content,
        insertCanvasId as string,
        input.src,
        input.insertAfter,
      );
      // A doc.json page rewrite records its version first (a no-op for an MDX page).
      // A failed history write fails the save with a typed 500, before the page changes.
      const historyRefusal = await recordPageVersion(docsRoot, loadedDoc.fileAbs, nextContent, loadedDoc.content);
      if (historyRefusal) return historyRefusal;
      await fs.atomicWrite(loadedDoc.fileAbs, nextContent);
      response.mdx_content = nextContent;
      response.mdx_content_hash = createContentHash(nextContent);
    }
    return { ok: true, response };
  });
}

export const DeleteCanvasSidecarInput = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  src: Schema.mutableKey(Schema.String),
  removeReference: Schema.mutableKey(Schema.optionalKey(Schema.Boolean)),
  canvasId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  originalHash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  sessionId: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type DeleteCanvasSidecarInput = typeof DeleteCanvasSidecarInput.Type

export const DeleteCanvasSidecarResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)), response: Schema.mutableKey(Schema.Struct({ path: Schema.mutableKey(Schema.String), canvas_path: Schema.mutableKey(Schema.String), mdx_content_hash: Schema.mutableKey(Schema.optionalKey(Schema.String)), deleted: Schema.mutableKey(Schema.Literal(true)) })) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), status: Schema.mutableKey(Schema.Number), detail: Schema.mutableKey(Schema.String), current_hash: Schema.mutableKey(Schema.optionalKey(Schema.String)), original_hash: Schema.mutableKey(Schema.optionalKey(Schema.String)), held_by: Schema.mutableKey(Schema.optionalKey(DraftLockInfo)) })])
export type DeleteCanvasSidecarResult = typeof DeleteCanvasSidecarResult.Type

/**
 * Deletes a doc-relative canvas sidecar, optionally removing its `<Canvas>`
 * MDX reference from the referencing doc (hash-preconditioned).
 */
// Stays async: a route handler; every expected failure is a returned result.
export async function deleteCanvasSidecar(
  docsRoot: string,
  input: DeleteCanvasSidecarInput,
): Promise<DeleteCanvasSidecarResult> {
  const loaded = await loadCanvasSidecarByDocPath(docsRoot, input.docPath, input.src);
  if ("error" in loaded) {
    return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
  }
  const lockCheck = draftLockStore.forRoot(docsRoot).checkForMutation(
    { kind: "canvas", path: loaded.canvasRelPath },
    input.sessionId,
  );
  if (lockCheck.blocked) {
    return {
      ok: false,
      status: 423,
      detail: "Draft in progress — another session is editing this file.",
      held_by: lockCheck.heldBy,
    };
  }
  const fs = docsFs(docsRoot);
  // Every target this delete changes, before the first write.
  const preflight = fs.preflight([
    { path: loaded.canvasAbs, intent: "remove" },
    ...(input.removeReference ? [{ path: loaded.docAbs, intent: "write" as const }] : []),
  ]);
  if (!preflight.ok) return { ok: false, status: preflight.status, detail: preflight.detail };
  let mdxContentHash: string | undefined;
  if (input.removeReference) {
    // Removing the MDX reference rewrites the page, so it needs the page hash under CODECAINE_DOCS_REQUIRE_HASH=1.
    const hashRequired = hashRequiredRefusal(input.originalHash, loaded.docContentHash);
    if (hashRequired) return hashRequired;
    if (input.originalHash && input.originalHash !== loaded.docContentHash) {
      return {
        ok: false,
        status: 409,
        detail: "Docs document is stale; reload before canceling canvas insertion.",
        current_hash: loaded.docContentHash,
        original_hash: input.originalHash,
      };
    }
    const canvasId =
      input.canvasId ?? ((loaded.canvas as Record<string, unknown>).id as string | undefined);
    if (!canvasId || !isSafeCanvasMdxId(canvasId)) {
      return { ok: false, status: 400, detail: "Canvas MDX id is invalid" };
    }
    const nextContent = removeCanvasReferenceFromContent(loaded.docContent, canvasId, input.src);
    if (nextContent !== loaded.docContent) {
      const historyRefusal = await recordPageVersion(docsRoot, loaded.docAbs, nextContent, loaded.docContent);
      if (historyRefusal) return historyRefusal;
      await fs.atomicWrite(loaded.docAbs, nextContent);
    }
    mdxContentHash = createContentHash(nextContent);
  }
  await fs.unlink(loaded.canvasAbs);
  await reindexSourcesBestEffort(docsRoot, [], [loaded.canvasRelPath]);
  return {
    ok: true,
    response: {
      path: loaded.docPath,
      canvas_path: loaded.canvasRelPath,
      ...(mdxContentHash !== undefined ? { mdx_content_hash: mdxContentHash } : {}),
      deleted: true as const,
    },
  };
}
