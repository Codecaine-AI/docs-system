import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import { join } from "node:path";

import { Elysia, sse, t } from "elysia";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { ACTION_REGISTRY, buildBlocksDiscovery } from "@codecaine-ai/docs-model";

import type { DocsStore } from "./store";
import { normalizeTreeRoot } from "./docs-tree";
import { ifNoneMatchHits } from "./tree-etag";

export { treeEtag } from "./tree-etag";
import { bundleResponse, createContentHash } from "./bundle";
import {
  MAX_CANVAS_FILE_BYTES,
  MAX_SEQUENCE_FILE_BYTES,
  resolveCanvasSidecarRootRelativePath,
  resolveSequenceSidecarRootRelativePath,
} from "./confine";
import { listCanvasSidecars, validateCanvasPayload } from "./canvas-sidecar";
import { textMeasureReady } from "./text-measure";
import { validateSequencePayload } from "./sequence-sidecar";
import type { DocsChangeEvent } from "./docs-events";
import { hasActiveSiblingProposal } from "./proposal-ops";
import {
  GLOBAL_THEME_ID,
  isRecord,
  isValidThemeId,
  listThemes,
  readRepoTheme,
  readThemeFolder,
  themesRootFor,
  themesRootForId,
  writeRepoTheme,
} from "./themes";
import {
  importCodeTheme,
  listCodeThemes,
  readActiveCodeTheme,
  readCodeTheme,
  writeActiveCodeTheme,
} from "./code-themes";

/**
 * GET /api/blocks payload — the agent edit-surface discovery document, so
 * agents learn HOW to edit each block type instead of reverse-engineering
 * props JSON. Pure static metadata derived entirely from docs-model exports
 * (kernel op vocabulary in doc-ops.ts + the component registry), computed
 * once at module load: no doc loading, no per-request work, no auth changes.
 *
 * The viewer's block registry carries richer render-level `agentDescription`
 * prose per block type; that is INTENTIONALLY not served here — the server
 * must not depend on docs-viewer. A future unification can move those prose
 * descriptions into docs-model and surface them from this endpoint.
 */
const BLOCKS_DISCOVERY = buildBlocksDiscovery();

/**
 * Permissive dev CORS. This server is a LOCAL DEV TOOL serving a repo on the
 * developer's own machine; cross-origin editor SPAs (e.g. Canvas Studio, a
 * separate Vite app on another port) call `/api/*` directly, so every origin
 * is allowed to read and write. Do not ship this policy on anything exposed
 * beyond localhost.
 */
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "Content-Type",
} as const;

// Stays async: builds the Response of an Elysia handler at the HTTP boundary.
/**
 * Serve an asset file, honouring a single-range `Range: bytes=…` header.
 * Browsers only let a `<video>` seek when the server answers ranges: a plain
 * 200 with the whole body leaves the scrubber inert, so playback restarts
 * from wherever it was. Multi-range and malformed headers get the full body;
 * an out-of-bounds range gets 416.
 */
async function assetResponse(
  docsRoot: string,
  assetAbs: string,
  contentType: string,
  rangeHeader: string | null,
): Promise<Response> {
  // Every byte served comes through the docs-root chokepoint.
  const fs = docsFs(docsRoot);
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Cache-Control": "private, max-age=300",
    "Accept-Ranges": "bytes",
  };
  const size = (await fs.stat(assetAbs)).size;
  const match = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader) : null;
  if (!match || (match[1] === "" && match[2] === "")) {
    return new Response(await fs.readFile(assetAbs), { headers });
  }
  let start: number;
  let end: number;
  if (match[1] === "") {
    // Suffix range: the last N bytes.
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
  }
  const length = end - start + 1;
  const bytes = await fs.readRange(assetAbs, start, length);
  return new Response(bytes, { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}` } });
}

/** Convert internal camelCase records into the server's snake_case wire shape. */
function toSnakeCaseWire(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toSnakeCaseWire);
  if (value === null || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      toSnakeCaseWire(entry),
    ]),
  );
}

/**
 * `createDocsRoutes(store, options)` — the full docs read+write HTTP surface as an
 * Elysia plugin, mounted under `/api/*`. Read routes keep the exact
 * paths/response shapes the standalone read-only serve app exposed; write
 * routes mirror the reference host's `/projects/:id/docs/*` contracts
 * (ops with `expected_hash` -> 409, draft locks -> 423, annotations, assets,
 * move, undo, SSE change events) minus the project scoping.
 *
 * Route table:
 *   GET  /api/tree                          -> { tree }
 *   GET  /api/bundle?path=                  -> { path, document_path, doc, doc_hash, annotations, annotations_hash }
 *   GET  /api/markdown?path=                -> { markdown }
 *   GET  /api/canvas?src=                   -> { canvas_path, canvas_document_path, content_hash, canvas }
 *   GET  /api/canvases                      -> { canvases: [{ src, canvas_path, id, title, updated_at }] }
 *   GET  /api/canvas-by-doc?path=&src=      -> doc-relative sidecar read
 *   GET  /api/sequence?src=                 -> { sequence_path, sequence_document_path, content_hash, sequence }
 *   GET  /api/sequence-by-doc?path=&src=    -> doc-relative sequence sidecar read
 *   GET  /api/asset?path=                   -> raw asset bytes
 *   GET  /api/backlinks?target=             -> { target, backlinks }
 *   GET  /api/blocks                        -> { schemaVersion, ops, components } (static edit-surface discovery)
 *   GET  /api/themes                        -> { themes: [{ id, name, global? }] } (global first when configured)
 *   GET  /api/themes/:themeId               -> { theme: { id, manifest, components } } | 404
 *   POST /api/themes                        -> 201 { theme } | 400 (writes <root>/<id>/ folder) | 403 themeLocked
 *   GET  /api/code-themes                   -> { codeThemes: [{ id, name, type, builtin?, source }] } (built-ins first)
 *   GET  /api/code-themes/active            -> { id, codeTheme } (dark-plus when unset or stale)
 *   PUT  /api/code-themes/active            -> { id, codeTheme } | 400 unknown id | 403 themeLocked | 409 no root
 *   GET  /api/code-themes/:codeThemeId      -> { codeTheme } | 404
 *   POST /api/code-themes/import            -> 201 { codeTheme, path, provenance, warnings } | 400 | 403 themeLocked | 409 no root
 *                                              body { from?: "auto"|"cursor"|"vscode", id?, name? } — editor
 *                                              sources only; file paths are CLI-only (`docs code-theme import --from <path>`)
 *   POST /api/ops                           -> doc ops or one forwarded canvas/sequence action | 400/409/422/423/428
 *   GET  /api/annotations?path=             -> { annotations, hash }
 *   POST /api/annotations                   -> 201 { annotation, annotations, hash } | 409/423
 *   POST /api/annotations/:annotationId/replies -> { annotations, hash } | 404/409/423
 *   POST /api/annotations/:annotationId/resolve -> { annotations, hash } | 404/409/423
 *   PUT  /api/annotations/:annotationId/thread  -> { annotation, annotations, hash } | 404/409/422/423
 *                                              body { path, thread: { id, title? } | null }. null clears it.
 *   GET  /api/proposals?path=               -> { proposals, hash }
 *   POST /api/proposals                     -> 201 { proposal, proposals, hash } | 400/409/423
 *   POST /api/proposals/:id/accept          -> accepted proposal + applied doc/patch | 404/409/423
 *   POST /api/proposals/:id/reject          -> rejected proposal + proposal sidecar | 404/409/423
 *   GET  /api/changesets                    -> { changesets } (optional ?path= filter)
 *   POST /api/changesets                    -> 201 { changeset } | 400/422/423
 *   POST /api/changesets/:id/accept         -> { changeset, patch_id } | 404/409/423
 *   POST /api/changesets/:id/reject         -> { changeset } | 404/409/423
 *   POST /api/changesets/:id/undo           -> { changeset } | 404/409/423
 *   POST /api/changesets/:id/bind           -> { changeset } | 400/404/409 (body { pr_url })
 *   GET  /api/history?path=                 -> { path, live_hash, versions } (newest first)
 *   POST /api/history/restore               -> { path, hash, version } | 404/409/422/423
 *   POST /api/draft-lock/acquire            -> { ok, lock } | 423 { ok:false, reason, heldBy }
 *   POST /api/draft-lock/heartbeat          -> same as acquire
 *   POST /api/draft-lock/release            -> { ok: true }
 *   POST /api/assets (multipart)            -> 201 { src, path, document_path, content_type, size, filename }
 *   POST /api/assets/video (multipart)      -> 201 same shape; strict video allowlist, 64MB cap, assets/videos/
 *   POST /api/move                          -> { moved, rewrittenSources, failures } | 423
 *   POST /api/title                         -> { ok } | 409 body { path, title, expected_hash }: sets doc.json's title
 *   POST /api/undo                          -> { ok, doc|canvas|sequence, hash } | 404/409/423
 *   PUT  /api/canvas                        -> save existing sidecar | 409/423. Two body forms:
 *                                              {path, src, ...} = doc-relative (src resolved against
 *                                              the referencing doc's directory); {src, ...} with no
 *                                              path = src-rooted (docs-root-relative src, the form
 *                                              Canvas Studio saves after GET /api/canvases; response
 *                                              carries path/document_path as explicit nulls)
 *   POST /api/canvas                        -> 201 create sidecar (+ optional MDX insert) | 409/423
 *   DELETE /api/canvas?path=&src=           -> { path, canvas_path, mdx_content_hash?, deleted } | 423
 *   PUT  /api/sequence                      -> save existing doc-relative sequence sidecar | 409/423
 *   POST /api/sequence                      -> 201 create sequence sidecar | 409/423
 *   DELETE /api/sequence?path=&src=         -> { path, sequence_path, deleted } | 423
 *   GET  /api/events                        -> SSE change-event stream
 *
 * `options.themeLocked` marks this host a theme CONSUMER (`docs-cli serve
 * --theme-locked`): POST /api/themes is refused with 403 before any
 * validation or write — the primary docs-system app owns the themes/ folder.
 * Theme READS stay open; locked viewers still inherit the repo theme.
 * `options.themesRoot` redirects all theme reads and writes; absent it, the
 * themes/ folder remains the sibling of `store.docsRoot`.
 * `options.globalThemesRoot` enables the shared GLOBAL theme (reserved id
 * `global`, stored at `<globalThemesRoot>/global/`): it lists first, and
 * reads/writes of that id go there — never to the repo. Absent it, the id
 * is unavailable (404 on read, 400 on write). The factory never reads the
 * environment; hosts resolve the root (themes.ts resolveGlobalThemesRoot).
 * `options.codeThemesRoot` is the machine's central CODE theme folder
 * (code-themes.ts resolveCodeThemesRoot, `<state dir>/code-themes/`): code
 * themes style every code surface independent of the page theme. Absent
 * it, only the built-ins list, the active theme is Dark+, and imports /
 * activation answer 409. Imports and PUT active obey `themeLocked` like
 * POST /api/themes.
 *
 * NOTE (SSE): Elysia treats an async generator handler as a stream natively;
 * yields wrapped with the `sse()` helper flip the response into SSE mode
 * with a single, correct `text/event-stream` content-type — do NOT also set
 * it manually via `set.headers`, Bun merges the two into
 * "text/event-stream, text/plain" which browsers' EventSource rejects.
 */
export function createDocsRoutes(
  store: DocsStore,
  options?: { themeLocked?: boolean; themesRoot?: string; globalThemesRoot?: string; codeThemesRoot?: string },
) {
  const themesRoot = options?.themesRoot ?? themesRootFor(store.docsRoot);
  const globalThemesRoot = options?.globalThemesRoot;
  const codeThemesRoot = options?.codeThemesRoot;
  // Start loading the exact text-measure backend now: every save-time lint awaits it.
  void textMeasureReady();
  // The route handlers stay async: each is an Elysia handler, the HTTP boundary that calls the store facades.
  return new Elysia({ name: "docs-server-routes" })
    // -- dev CORS (see CORS_HEADERS above) -------------------------------------
    // onRequest runs before routing, so success, validation-error, and 404
    // responses all carry the headers — verified for both the standalone
    // plugin and hosts mounting it via .use().
    .onRequest(({ set }) => {
      Object.assign(set.headers, CORS_HEADERS);
    })
    .options(
      "/api/*",
      () => new Response(null, { status: 204, headers: CORS_HEADERS }),
    )

    // -- reads ---------------------------------------------------------------
    .get("/api/tree", async ({ query, set, request }) => {
      const parsedRoot = normalizeTreeRoot(typeof query.root === "string" ? query.root : undefined);
      if (!parsedRoot.ok) {
        set.status = 400;
        return { detail: "Invalid `root` path: must be a clean relative path without `..` or `\\`." };
      }
      const normalizedRoot = parsedRoot.root;
      const docsOnly = query.docsOnly === "1" || query.docsOnly === "true";
      try {
        // The index computes the revision once per build (or slices in memory when warm).
        const { tree, revision } = await store.treeSnapshot(
          normalizedRoot !== null || docsOnly ? { root: normalizedRoot, docsOnly } : undefined,
        );
        const etag = `"${revision}"`;
        set.headers["etag"] = etag;
        set.headers["cache-control"] = "no-cache";
        if (ifNoneMatchHits(request.headers.get("if-none-match"), etag)) {
          set.status = 304;
          return new Response(null, { status: 304, headers: set.headers as HeadersInit });
        }
        return { tree };
      } catch (error) {
        set.status = 500;
        return {
          detail: `Failed to walk docs tree: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    })
    .get(
      "/api/bundle",
      async ({ query, set }) => {
        const loaded = await store.bundle(query.path);
        if ("error" in loaded) {
          set.status = loaded.error.status;
          return { detail: loaded.error.detail };
        }
        return bundleResponse(loaded);
      },
      { query: t.Object({ path: t.String({ minLength: 1 }) }) },
    )
    .get(
      "/api/markdown",
      async ({ query, set }) => {
        const projected = await store.projection(query.path);
        if ("error" in projected) {
          set.status = projected.error.status;
          return { detail: projected.error.detail };
        }
        return projected;
      },
      { query: t.Object({ path: t.String({ minLength: 1 }) }) },
    )
    .get(
      "/api/canvas",
      async ({ query, set }) => {
        const src = query.src;
        const canvasRelPath = resolveCanvasSidecarRootRelativePath(store.docsRoot, src);
        if (!canvasRelPath) {
          set.status = 400;
          return { detail: `Invalid canvas sidecar path: ${src}` };
        }
        const canvasAbs = join(store.docsRoot, canvasRelPath);
        let st;
        try {
          st = await docsFs(store.docsRoot).stat(canvasAbs);
        } catch {
          set.status = 404;
          return { detail: `Canvas sidecar not found: ${src}` };
        }
        if (!st.isFile()) {
          set.status = 404;
          return { detail: `Canvas sidecar is not a file: ${src}` };
        }
        if (st.size > MAX_CANVAS_FILE_BYTES) {
          set.status = 413;
          return { detail: `Canvas sidecar exceeds size cap: ${src}` };
        }
        const canvasContent = await docsFs(store.docsRoot).readFile(canvasAbs, "utf8");
        let canvas: unknown;
        try {
          canvas = JSON.parse(canvasContent);
        } catch {
          set.status = 400;
          return { detail: `Canvas sidecar is invalid JSON: ${src}` };
        }
        const payloadValidation = validateCanvasPayload(canvas);
        if (!payloadValidation.ok) {
          set.status = 400;
          return { detail: payloadValidation.detail };
        }
        return {
          canvas_path: canvasRelPath,
          canvas_document_path: `docs/${canvasRelPath}`,
          content_hash: createContentHash(canvasContent),
          canvas,
        };
      },
      { query: t.Object({ src: t.String({ minLength: 1 }) }) },
    )
    // Read-only inventory of every addressable canvas sidecar under the docs
    // root — external canvas editors (Canvas Studio) list canvases here, then
    // read/save each via GET /api/canvas?src= and PUT /api/canvas.
    .get("/api/canvases", async ({ set }) => {
      try {
        return { canvases: await listCanvasSidecars(store.docsRoot) };
      } catch (error) {
        set.status = 500;
        return {
          detail: `Failed to scan canvas sidecars: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    })
    .get(
      "/api/canvas-by-doc",
      async ({ query, set }) => {
        const loaded = await store.canvasByDocPath(query.path, query.src);
        if ("error" in loaded) {
          set.status = loaded.error.status;
          return { detail: loaded.error.detail };
        }
        return {
          path: loaded.docPath,
          document_path: `docs/${loaded.docPath}`,
          canvas_path: loaded.canvasRelPath,
          canvas_document_path: `docs/${loaded.canvasRelPath}`,
          content_hash: loaded.canvasContentHash,
          canvas: loaded.canvas,
        };
      },
      {
        query: t.Object({
          path: t.String({ minLength: 1 }),
          src: t.String({ minLength: 1 }),
        }),
      },
    )
    .get(
      "/api/sequence",
      async ({ query, set }) => {
        const src = query.src;
        const sequenceRelPath = resolveSequenceSidecarRootRelativePath(store.docsRoot, src);
        if (!sequenceRelPath) {
          set.status = 400;
          return { detail: `Invalid sequence sidecar path: ${src}` };
        }
        const sequenceAbs = join(store.docsRoot, sequenceRelPath);
        let st;
        try {
          st = await docsFs(store.docsRoot).stat(sequenceAbs);
        } catch {
          set.status = 404;
          return { detail: `Sequence sidecar not found: ${src}` };
        }
        if (!st.isFile()) {
          set.status = 404;
          return { detail: `Sequence sidecar is not a file: ${src}` };
        }
        if (st.size > MAX_SEQUENCE_FILE_BYTES) {
          set.status = 413;
          return { detail: `Sequence sidecar exceeds size cap: ${src}` };
        }
        const sequenceContent = await docsFs(store.docsRoot).readFile(sequenceAbs, "utf8");
        let sequence: unknown;
        try {
          sequence = JSON.parse(sequenceContent);
        } catch {
          set.status = 400;
          return { detail: `Sequence sidecar is invalid JSON: ${src}` };
        }
        const payloadValidation = validateSequencePayload(sequence);
        if (!payloadValidation.ok) {
          set.status = 400;
          return { detail: payloadValidation.detail };
        }
        return {
          sequence_path: sequenceRelPath,
          sequence_document_path: `docs/${sequenceRelPath}`,
          content_hash: createContentHash(sequenceContent),
          sequence,
        };
      },
      { query: t.Object({ src: t.String({ minLength: 1 }) }) },
    )
    .get(
      "/api/sequence-by-doc",
      async ({ query, set }) => {
        const loaded = await store.sequenceByDocPath(query.path, query.src);
        if ("error" in loaded) {
          set.status = loaded.error.status;
          return { detail: loaded.error.detail };
        }
        return {
          path: loaded.docPath,
          document_path: `docs/${loaded.docPath}`,
          sequence_path: loaded.sequenceRelPath,
          sequence_document_path: `docs/${loaded.sequenceRelPath}`,
          content_hash: loaded.sequenceContentHash,
          sequence: loaded.sequence,
        };
      },
      {
        query: t.Object({
          path: t.String({ minLength: 1 }),
          src: t.String({ minLength: 1 }),
        }),
      },
    )
    .get(
      "/api/asset",
      async ({ query, set, request }) => {
        const result = await store.readAsset(query.path);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        return assetResponse(store.docsRoot, result.assetAbs, result.contentType, request.headers.get("range"));
      },
      { query: t.Object({ path: t.String({ minLength: 1 }) }) },
    )
    .get(
      "/api/backlinks",
      async ({ query, set }) => {
        try {
          return { target: query.target, backlinks: await store.backlinks(query.target) };
        } catch (error) {
          set.status = 500;
          return {
            detail: `Failed to query backlinks index: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
      },
      { query: t.Object({ target: t.String({ minLength: 1 }) }) },
    )

    // Static edit-surface discovery — see BLOCKS_DISCOVERY above.
    .get("/api/blocks", () => BLOCKS_DISCOVERY)

    // -- theme folders (docs/20-implementation/40-theming) ---------------------
    .get("/api/themes", async () => {
      return { themes: await listThemes(themesRoot, globalThemesRoot) };
    })
    .get("/api/themes/:themeId", async ({ params, set }) => {
      const root = themesRootForId(params.themeId, themesRoot, globalThemesRoot);
      const { theme, unreadable } = root ? await readThemeFolder(root, params.themeId) : { theme: null, unreadable: [] };
      if (unreadable.length > 0) {
        // Not a 404: clients read that as "not created yet" and write a new theme over the file.
        set.status = 500;
        return {
          detail: `Theme ${JSON.stringify(params.themeId)} has a file that cannot be read: ${unreadable.join(", ")}.`,
        };
      }
      if (!theme) {
        set.status = 404;
        return { detail: `No theme named ${JSON.stringify(params.themeId)}.` };
      }
      return { theme };
    })
    .post("/api/themes", async ({ body, set }) => {
      if (options?.themeLocked) {
        // Refused BEFORE validation: on a locked serve no payload, however
        // well-formed, may touch themes/ — the primary app owns the theme.
        set.status = 403;
        return {
          detail: "Theme is locked on this serve: edit the theme in the primary docs-system app.",
        };
      }
      const payload = (body ?? {}) as { id?: unknown; manifest?: unknown; components?: unknown };
      if (typeof payload.id !== "string" || !isValidThemeId(payload.id)) {
        set.status = 400;
        return { detail: "Theme id must be a lowercase slug ([a-z0-9-], max 64 chars)." };
      }
      if (!isRecord(payload.manifest)) {
        set.status = 400;
        return { detail: "Theme manifest must be an object." };
      }
      const components = payload.components ?? {};
      if (!isRecord(components) || !Object.values(components).every(isRecord)) {
        set.status = 400;
        return { detail: "Theme components must be an object with one token object per component." };
      }
      const root = themesRootForId(payload.id, themesRoot, globalThemesRoot);
      if (!root) {
        set.status = 400;
        return {
          detail: `Theme id ${JSON.stringify(GLOBAL_THEME_ID)} is reserved for the shared global theme, which this host does not serve.`,
        };
      }
      await writeRepoTheme(root, {
        id: payload.id,
        manifest: payload.manifest,
        components: components as Record<string, Record<string, unknown>>,
      });
      set.status = 201;
      return { theme: await readRepoTheme(root, payload.id) };
    })

    // -- code themes: the central code style (code-themes.ts) ------------------
    .get("/api/code-themes", async () => {
      return { codeThemes: await listCodeThemes(codeThemesRoot) };
    })
    // Static segment: Elysia matches it before the :codeThemeId param, and
    // `active` is a reserved code theme id.
    .get("/api/code-themes/active", async () => {
      return readActiveCodeTheme(codeThemesRoot);
    })
    .put("/api/code-themes/active", async ({ body, set }) => {
      if (options?.themeLocked) {
        set.status = 403;
        return {
          detail: "Theme is locked on this serve: choose the code theme in the primary docs-system app.",
        };
      }
      if (!codeThemesRoot) {
        set.status = 409;
        return { detail: "This host has no code-themes folder configured; the active code theme is fixed." };
      }
      const id = (body as { id?: unknown } | null)?.id;
      if (typeof id !== "string") {
        set.status = 400;
        return { detail: "Active code theme id must be a string." };
      }
      try {
        return await writeActiveCodeTheme(codeThemesRoot, id);
      } catch (error) {
        set.status = 400;
        return { detail: error instanceof Error ? error.message : String(error) };
      }
    })
    .get("/api/code-themes/:codeThemeId", async ({ params, set }) => {
      const codeTheme = await readCodeTheme(codeThemesRoot, params.codeThemeId);
      if (!codeTheme) {
        set.status = 404;
        return { detail: `No code theme named ${JSON.stringify(params.codeThemeId)}.` };
      }
      return { codeTheme };
    })
    .post("/api/code-themes/import", async ({ body, set }) => {
      if (options?.themeLocked) {
        set.status = 403;
        return {
          detail: "Theme is locked on this serve: import code themes in the primary docs-system app.",
        };
      }
      if (!codeThemesRoot) {
        set.status = 409;
        return { detail: "This host has no code-themes folder configured; imports are unavailable." };
      }
      const payload = (body ?? {}) as { from?: unknown; id?: unknown; name?: unknown };
      const from = payload.from ?? "auto";
      if (from !== "auto" && from !== "cursor" && from !== "vscode") {
        set.status = 400;
        return { detail: 'Code theme import "from" must be "auto", "cursor", or "vscode".' };
      }
      if (payload.id !== undefined && typeof payload.id !== "string") {
        set.status = 400;
        return { detail: "Code theme id must be a string." };
      }
      if (payload.name !== undefined && typeof payload.name !== "string") {
        set.status = 400;
        return { detail: "Code theme name must be a string." };
      }
      try {
        const result = await importCodeTheme({
          root: codeThemesRoot,
          from,
          id: payload.id as string | undefined,
          name: payload.name as string | undefined,
        });
        set.status = 201;
        return {
          codeTheme: result.theme,
          path: result.path,
          provenance: result.provenance,
          warnings: result.warnings,
        };
      } catch (error) {
        set.status = 400;
        return { detail: error instanceof Error ? error.message : String(error) };
      }
    })

    // -- doc ops ---------------------------------------------------------------
    .post(
      "/api/ops",
      async ({ body, set }) => {
        const ops = body.ops as DocOp[];
        const forwardedOps = ops.filter((op) => {
          if (op.type !== "componentAction") return false;
          const action = ACTION_REGISTRY.get(op.action);
          return !!action && "forward" in action;
        });
        if (forwardedOps.length > 0) {
          if (ops.length !== 1) {
            set.status = 400;
            return {
              detail: "Forwarded actions must be sent alone.",
              issues: [
                { path: "$.ops", message: "Forwarded actions must be sent alone." },
              ],
            };
          }
          const op = forwardedOps[0] as Extract<DocOp, { type: "componentAction" }>;
          const forwardedAction = ACTION_REGISTRY.get(op.action);
          const authority =
            forwardedAction && "forward" in forwardedAction
              ? forwardedAction.forward.authority
              : undefined;

          if (authority === "sequence") {
            const result = await store.forwardSequenceAction(
              body.path,
              op,
              body.expected_hash,
              body.expected_sequence_hash,
              body.session_id,
            );
            if (!result.ok) {
              set.status = result.status;
              return {
                detail: result.detail,
                current_hash: result.current_hash,
                expected_hash: result.expected_hash,
                issues: result.issues,
                held_by: result.held_by,
              };
            }
            store.publishChange({
              path: result.sequenceRelPath,
              changedIds: result.changedIds,
              patchId: result.patchId,
              actor: body.session_id ?? "anonymous",
            });
            return {
              sequence: result.sequence,
              sequence_hash: result.sequenceHash,
              patch_id: result.patchId,
            };
          }

          const result = await store.forwardCanvasAction(
            body.path,
            op,
            body.expected_hash,
            body.expected_canvas_hash,
            body.session_id,
          );
          if (!result.ok) {
            set.status = result.status;
            return {
              detail: result.detail,
              current_hash: result.current_hash,
              expected_hash: result.expected_hash,
              issues: result.issues,
              held_by: result.held_by,
            };
          }
          store.publishChange({
            path: result.canvasRelPath,
            changedIds: result.changedIds,
            patchId: result.patchId,
            actor: body.session_id ?? "anonymous",
          });
          return {
            canvas: result.canvas,
            canvas_hash: result.canvasHash,
            patch_id: result.patchId,
          };
        }

        // An old slash command, a cross-page paste and an undo can send the
        // same insert, including the same title and markup. Only the factory
        // that creates a fresh block can safely omit a generated default.
        const result = await store.applyDocOps(
          body.path,
          ops,
          body.expected_hash,
          body.session_id,
          "editor",
          body.preserves_media_text,
        );
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            code: result.code,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            issues: result.issues,
            held_by: result.held_by,
          };
        }
        store.publishChange({
          path: body.path,
          changedIds: [...ops, ...(result.normalization?.ops ?? [])]
            .map((op) => ("blockId" in op ? op.blockId : undefined))
            .filter((id): id is string => !!id),
          patchId: result.patchId,
          actor: body.session_id ?? "anonymous",
        });
        return { doc: result.doc, hash: result.hash, patch_id: result.patchId, lint: result.lint, normalization: result.normalization };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          ops: t.Array(t.Any(), { minItems: 1 }),
          expected_hash: t.Optional(t.String()),
          expected_canvas_hash: t.Optional(t.String()),
          expected_sequence_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
          preserves_media_text: t.Optional(t.Boolean()),
        }),
      },
    )

    // -- annotations ------------------------------------------------------------
    .get(
      "/api/annotations",
      async ({ query, set }) => {
        const result = await store.annotations(query.path);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        return { annotations: result.annotations, hash: result.hash };
      },
      { query: t.Object({ path: t.String({ minLength: 1 }) }) },
    )
    .post(
      "/api/annotations",
      async ({ body, set }) => {
        const result = await store.addAnnotation(
          body.path,
          {
            target: body.target,
            body: body.body,
            intent: body.intent,
            author: body.author,
            ...(body.expected_hash !== undefined ? { expectedHash: body.expected_hash } : {}),
          },
          body.session_id,
        );
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            held_by: result.held_by,
          };
        }
        set.status = 201;
        return { annotation: result.annotation, annotations: result.annotations, hash: result.hash };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          target: t.Any(),
          body: t.String({ minLength: 1 }),
          intent: t.Union([t.Literal("note"), t.Literal("agent-request")]),
          author: t.String({ minLength: 1 }),
          expected_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/api/annotations/:annotationId/replies",
      async ({ params, body, set }) => {
        const result = await store.addAnnotationReply(
          body.path,
          params.annotationId,
          {
            body: body.body,
            author: body.author ?? "anonymous",
            ...(body.expected_hash !== undefined ? { expectedHash: body.expected_hash } : {}),
          },
          body.session_id,
        );
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            held_by: result.held_by,
          };
        }
        return { annotations: result.annotations, hash: result.hash };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          body: t.String({ minLength: 1 }),
          author: t.Optional(t.String({ minLength: 1 })),
          expected_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/api/annotations/:annotationId/resolve",
      async ({ params, body, set }) => {
        const result = await store.resolveAnnotation(
          body.path,
          params.annotationId,
          body.expected_hash,
          body.session_id,
          body.response,
        );
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            held_by: result.held_by,
          };
        }
        return { annotations: result.annotations, hash: result.hash };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          expected_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
          response: t.Optional(t.String()),
        }),
      },
    )
    .put(
      "/api/annotations/:annotationId/thread",
      async ({ params, body, set }) => {
        const result = await store.setAnnotationThread(
          body.path,
          params.annotationId,
          { thread: body.thread, ...(body.expected_hash !== undefined ? { expectedHash: body.expected_hash } : {}) },
          body.session_id,
        );
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            held_by: result.held_by,
          };
        }
        return { annotation: result.annotation, annotations: result.annotations, hash: result.hash };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          thread: t.Union([
            t.Object({ id: t.String({ minLength: 1 }), title: t.Optional(t.String()) }),
            t.Null(),
          ]),
          expected_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
        }),
      },
    )

    // -- staged proposals ------------------------------------------------------
    .get(
      "/api/proposals",
      async ({ query, set }) => {
        const result = await store.proposals(query.path);
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            issues: result.issues,
            held_by: result.held_by,
          };
        }
        return { proposals: result.proposals, hash: result.hash };
      },
      { query: t.Object({ path: t.String({ minLength: 1 }) }) },
    )
    .post(
      "/api/proposals",
      async ({ body, set }) => {
        const result = await store.stageProposal(body.path, {
          ops: body.ops as DocOp[],
          summary: body.summary,
          ...(body.expected_hash !== undefined ? { expectedHash: body.expected_hash } : {}),
          ...(body.annotation_id !== undefined ? { annotationId: body.annotation_id } : {}),
          ...(body.alias !== undefined ? { alias: body.alias } : {}),
          ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
        }, "editor");
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            issues: result.issues,
            held_by: result.held_by,
          };
        }
        set.status = 201;
        return { proposal: result.proposal, proposals: result.proposals, hash: result.hash, lint: result.lint };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          ops: t.Array(t.Any(), { minItems: 1 }),
          summary: t.String({ minLength: 1 }),
          expected_hash: t.Optional(t.String()),
          annotation_id: t.Optional(t.String()),
          alias: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/api/proposals/:id/accept",
      async ({ params, body, set }) => {
        const result = await store.acceptProposal(body.path, params.id, {
          ...(body.expected_hash !== undefined ? { expectedHash: body.expected_hash } : {}),
          ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            issues: result.issues,
            lint: result.lint,
            held_by: result.held_by,
          };
        }
        store.publishChange({
          path: body.path,
          changedIds: result.proposal.changedBlockIds,
          patchId: result.patchId,
          actor: body.session_id ?? "anonymous",
        });
        const annotationResult = result.proposal.annotationId
          ? await store.annotations(body.path)
          : undefined;
        const annotation = annotationResult?.ok
          ? annotationResult.annotations.annotations.find(
              (item) => item.id === result.proposal.annotationId,
            )
          : undefined;
        return {
          proposal: result.proposal,
          proposals: result.proposals,
          hash: result.proposalsHash,
          lint: result.lint,
          normalization: result.normalization,
          doc: result.doc,
          doc_hash: result.hash,
          patch_id: result.patchId,
          ...(annotation ? { annotation } : {}),
        };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          expected_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/api/proposals/:id/reject",
      async ({ params, body, set }) => {
        const result = await store.rejectProposal(body.path, params.id, {
          ...(body.expected_hash !== undefined ? { expectedHash: body.expected_hash } : {}),
          ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            expected_hash: result.expected_hash,
            issues: result.issues,
            held_by: result.held_by,
          };
        }
        const annotationId = result.proposal.annotationId;
        if (
          body.resolve_annotation !== false &&
          annotationId &&
          !hasActiveSiblingProposal(result.proposals, result.proposal)
        ) {
          try {
            await store.resolveAnnotation(
              body.path,
              annotationId,
              undefined,
              body.session_id,
              "Rejected in review.",
            );
          } catch {
            // Annotation closure is best-effort; the proposal reject already succeeded.
          }
        }
        return { proposal: result.proposal, proposals: result.proposals, hash: result.hash };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          expected_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
          resolve_annotation: t.Optional(t.Boolean()),
        }),
      },
    )

    // -- multi-document change-sets -----------------------------------------
    .get(
      "/api/changesets",
      async ({ query, set }) => {
        const result = await store.changesets(query.path);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        return { changesets: toSnakeCaseWire(result.changesets) };
      },
      { query: t.Object({ path: t.Optional(t.String({ minLength: 1 })) }) },
    )
    .post(
      "/api/changesets",
      async ({ body, set }) => {
        const result = await store.changesetStage({
          summary: body.summary,
          ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
          ...(body.branch !== undefined ? { branch: body.branch } : {}),
          ...(body.annotation_id !== undefined ? { annotationId: body.annotation_id } : {}),
          ...(body.annotation_doc_path !== undefined ? { annotationDocPath: body.annotation_doc_path } : {}),
          ...(body.alias !== undefined ? { alias: body.alias } : {}),
          entries: body.entries.map((entry) => ({
            docPath: entry.path,
            proposalId: entry.proposal_id,
          })),
          treeOps: (body.tree_ops ?? []).map((op) => {
            if (op.kind === "create-doc") {
              return {
                kind: op.kind,
                docPath: op.doc_path,
                title: op.title,
                position: op.position,
              };
            }
            if (op.kind === "delete-doc") {
              return { kind: op.kind, docPath: op.doc_path, position: op.position };
            }
            return { kind: op.kind, from: op.from, to: op.to, position: op.position };
          }),
          ...(body.annotation_migrations !== undefined
            ? {
                annotationMigrations: body.annotation_migrations.map((migration) => ({
                  fromDocPath: migration.from_doc_path,
                  toDocPath: migration.to_doc_path,
                  blockIds: migration.block_ids,
                  ...(migration.remap !== undefined ? { remap: migration.remap } : {}),
                })),
              }
            : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        set.status = 201;
        return { changeset: toSnakeCaseWire(result.changeset) };
      },
      {
        body: t.Object({
          summary: t.String({ minLength: 1 }),
          session_id: t.Optional(t.String({ minLength: 1 })),
          branch: t.Optional(t.String({ minLength: 1 })),
          annotation_id: t.Optional(t.String({ minLength: 1 })),
          annotation_doc_path: t.Optional(t.String({ minLength: 1 })),
          alias: t.Optional(t.String({ minLength: 1 })),
          entries: t.Array(
            t.Object({
              path: t.String({ minLength: 1 }),
              proposal_id: t.String({ minLength: 1 }),
            }),
          ),
          tree_ops: t.Optional(
            t.Array(
              t.Union([
                t.Object({
                  kind: t.Literal("create-doc"),
                  doc_path: t.String({ minLength: 1 }),
                  title: t.String({ minLength: 1 }),
                  position: t.Integer({ minimum: 0 }),
                }),
                t.Object({
                  kind: t.Literal("delete-doc"),
                  doc_path: t.String({ minLength: 1 }),
                  position: t.Integer({ minimum: 0 }),
                }),
                t.Object({
                  kind: t.Literal("move-doc"),
                  from: t.String({ minLength: 1 }),
                  to: t.String({ minLength: 1 }),
                  position: t.Integer({ minimum: 0 }),
                }),
              ]),
            ),
          ),
          annotation_migrations: t.Optional(t.Array(t.Object({
            from_doc_path: t.String({ minLength: 1 }),
            to_doc_path: t.String({ minLength: 1 }),
            block_ids: t.Array(t.String({ minLength: 1 })),
            remap: t.Optional(t.Record(t.String({ minLength: 1 }), t.String({ minLength: 1 }))),
          }))),
        }),
      },
    )
    .post(
      "/api/changesets/:id/bind",
      async ({ params, body, set }) => {
        const result = await store.changesetBind(params.id, body.pr_url);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        return { changeset: toSnakeCaseWire(result.changeset) };
      },
      { body: t.Object({ pr_url: t.String({ minLength: 1 }) }) },
    )
    .post(
      "/api/changesets/:id/accept",
      async ({ params, body, set }) => {
        const result = await store.changesetAccept(params.id, body.session_id, body.resolved_by);
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            ...(result.failedEntry
              ? {
                  failed_entry: {
                    path: result.failedEntry.docPath,
                    proposal_id: result.failedEntry.proposalId,
                  },
                }
              : {}),
            ...(result.results ? { results: toSnakeCaseWire(result.results) } : {}),
            ...(result.rolledBack !== undefined ? { rolled_back: result.rolledBack } : {}),
            ...(result.rollbackFailures
              ? { rollback_failures: toSnakeCaseWire(result.rollbackFailures) }
              : {}),
            ...(result.conflict ? { conflict: toSnakeCaseWire(result.conflict) } : {}),
          };
        }
        return {
          changeset: toSnakeCaseWire(result.changeset),
          patch_id: result.patchId,
          ...(result.annotationFailure
            ? { annotation_failure: toSnakeCaseWire(result.annotationFailure) }
            : {}),
        };
      },
      { body: t.Object({ session_id: t.Optional(t.String({ minLength: 1 })), resolved_by: t.Optional(t.Union([t.Literal("person"), t.Literal("pr-merged"), t.Literal("pr-closed"), t.Literal("session-done")])) }) },
    )
    .post(
      "/api/changesets/:id/reject",
      async ({ params, body, set }) => {
        const result = await store.changesetReject(params.id, body.session_id, body.resolved_by);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        return { changeset: toSnakeCaseWire(result.changeset) };
      },
      { body: t.Object({ session_id: t.Optional(t.String({ minLength: 1 })), resolved_by: t.Optional(t.Union([t.Literal("person"), t.Literal("pr-merged"), t.Literal("pr-closed"), t.Literal("session-done")])) }) },
    )

    // -- page history ----------------------------------------------------------------
    .get(
      "/api/history",
      async ({ query, set }) => {
        const result = await store.history(query.path);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        return { path: result.path, live_hash: result.liveHash, versions: toSnakeCaseWire(result.versions) };
      },
      { query: t.Object({ path: t.String() }) },
    )
    .post(
      "/api/history/restore",
      async ({ body, set }) => {
        const result = await store.historyRestore(body.path, body.hash, body.expected_hash, body.session_id);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail, current_hash: result.current_hash, expected_hash: result.expected_hash };
        }
        return { path: result.path, hash: result.hash, restored_from: result.restoredFrom, version: toSnakeCaseWire(result.version) };
      },
      {
        body: t.Object({
          path: t.String(),
          hash: t.String({ minLength: 64, maxLength: 64 }),
          expected_hash: t.Optional(t.String({ minLength: 1 })),
          session_id: t.Optional(t.String({ minLength: 1 })),
        }),
      },
    )
    .post(
      "/api/changesets/:id/undo",
      async ({ params, body, set }) => {
        const result = await store.changesetUndo(params.id, body.session_id);
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            failed_patch_id: result.failedPatchId,
            undone_patch_ids: result.undonePatchIds,
            proposal_failures: result.proposalFailures
              ? toSnakeCaseWire(result.proposalFailures)
              : undefined,
          };
        }
        return { changeset: toSnakeCaseWire(result.changeset) };
      },
      { body: t.Object({ session_id: t.Optional(t.String({ minLength: 1 })) }) },
    )

    // -- draft locks ---------------------------------------------------------------
    .post(
      "/api/draft-lock/acquire",
      ({ body, set }) => {
        const result = store.locks.acquire({ kind: body.kind, path: body.path }, body.sessionId);
        if (!result.ok) {
          set.status = 423;
          return { ok: false, reason: "held-by-other" as const, heldBy: result.heldBy };
        }
        set.status = 200;
        return { ok: true, lock: result.lock };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          kind: t.Union([t.Literal("doc"), t.Literal("canvas"), t.Literal("sequence")]),
          sessionId: t.String({ minLength: 1 }),
        }),
      },
    )
    .post(
      "/api/draft-lock/heartbeat",
      ({ body, set }) => {
        const result = store.locks.heartbeat({ kind: body.kind, path: body.path }, body.sessionId);
        if (!result.ok) {
          set.status = 423;
          return { ok: false, reason: "held-by-other" as const, heldBy: result.heldBy };
        }
        set.status = 200;
        return { ok: true, lock: result.lock };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          kind: t.Union([t.Literal("doc"), t.Literal("canvas"), t.Literal("sequence")]),
          sessionId: t.String({ minLength: 1 }),
        }),
      },
    )
    .post(
      "/api/draft-lock/release",
      ({ body, set }) => {
        store.locks.release({ kind: body.kind, path: body.path }, body.sessionId);
        set.status = 200;
        return { ok: true };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          kind: t.Union([t.Literal("doc"), t.Literal("canvas"), t.Literal("sequence")]),
          sessionId: t.String({ minLength: 1 }),
        }),
      },
    )

    // -- assets ---------------------------------------------------------------
    .post(
      "/api/assets",
      async ({ body, set }) => {
        const result = await store.uploadAsset(body);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        set.status = 201;
        return result.response;
      },
      {
        body: t.Object({
          file: t.File(),
          bundlePath: t.String({ minLength: 1 }),
          kind: t.Optional(t.String()),
        }),
      },
    )

    // Dedicated VIDEO upload (editor drop-a-video-file flow): strict
    // extension/MIME allowlist, 64MB cap (413 over), writes into the bundle's
    // `assets/videos/` with collision-suffixed naming — see uploadDocVideoAsset.
    .post(
      "/api/assets/video",
      async ({ body, set }) => {
        const result = await store.uploadVideoAsset(body);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail };
        }
        set.status = 201;
        return result.response;
      },
      {
        body: t.Object({
          file: t.File(),
          bundlePath: t.String({ minLength: 1 }),
          kind: t.Optional(t.String()),
        }),
      },
    )

    // -- move ---------------------------------------------------------------
    .post(
      "/api/move",
      async ({ body, set }) => {
        const result = await store.moveDoc(body.fromPath, body.toPath, body.session_id);
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail, held_by: result.held_by };
        }
        return {
          moved: result.moved,
          rewrittenSources: result.rewrittenSources,
          failures: result.failures,
        };
      },
      {
        body: t.Object({
          fromPath: t.String({ minLength: 1 }),
          toPath: t.String({ minLength: 1 }),
          session_id: t.Optional(t.String()),
        }),
      },
    )

    // -- title --------------------------------------------------------------
    // The page H1 is doc.json's title. An H1 edit previews and applies the
    // title change in one call, guarded by the doc hash the page loaded.
    .post(
      "/api/title",
      async ({ body, set }) => {
        const target = { kind: "title" as const, path: body.path, title: body.title, expected_hash: body.expected_hash };
        const preview = await store.manageFiles(target);
        const result = preview.ok
          ? await store.manageFiles({ ...target, preview: false, expected_tree_hash: preview.tree_hash })
          : preview;
        if (!result.ok) {
          set.status = result.status ?? 409;
          return { detail: result.detail };
        }
        return { ok: true };
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          title: t.String({ minLength: 1 }),
          expected_hash: t.String({ minLength: 1 }),
        }),
      },
    )

    // -- undo ---------------------------------------------------------------
    .post(
      "/api/undo",
      async ({ body, set }) => {
        const result = await store.undoPatch(body.patch_id, body.session_id);
        if (!result.ok) {
          set.status = result.status;
          return {
            ok: false,
            detail: result.detail,
            current_hash: result.current_hash,
            held_by: result.held_by,
            failed_patch_id: result.failedPatchId,
            undone_patch_ids: result.undonePatchIds,
          };
        }
        store.publishChange({
          path: "",
          changedIds: [],
          patchId: body.patch_id,
          actor: "undo",
        });
        if (result.kind === "doc") {
          return { ok: true, doc: result.doc, hash: result.hash };
        }
        if (result.kind === "sequence") {
          return { ok: true, sequence: result.sequence, hash: result.hash };
        }
        if (result.kind === "compound") {
          return { ok: true, undone_patch_ids: result.undonePatchIds };
        }
        if (result.kind === "canvas") {
          return { ok: true, canvas: result.canvas, hash: result.hash };
        }
        return { ok: true, kind: result.kind };
      },
      {
        body: t.Object({
          patch_id: t.String({ minLength: 1 }),
          session_id: t.Optional(t.String()),
        }),
      },
    )

    // -- canvas sidecars: PUT save (doc-relative or src-rooted), POST/DELETE doc-relative --
    .put(
      "/api/canvas",
      async ({ body, set }) => {
        // No `path` => src-rooted form: `src` is docs-root-relative, exactly
        // the value GET /api/canvases lists and GET /api/canvas?src= reads.
        const result =
          body.path === undefined
            ? await store.saveCanvasSidecarBySrc({
                src: body.src,
                canvas: body.canvas,
                ...(body.original_hash !== undefined ? { originalHash: body.original_hash } : {}),
                ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
              })
            : await store.saveCanvasSidecar({
                docPath: body.path,
                src: body.src,
                canvas: body.canvas,
                ...(body.original_hash !== undefined ? { originalHash: body.original_hash } : {}),
                ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
              });
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            original_hash: result.original_hash,
            held_by: result.held_by,
          };
        }
        return result.response;
      },
      {
        body: t.Object({
          path: t.Optional(t.String({ minLength: 1 })),
          src: t.String({ minLength: 1 }),
          original_hash: t.Optional(t.String()),
          canvas: t.Any(),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/api/canvas",
      async ({ body, set }) => {
        const result = await store.createCanvasSidecar({
          docPath: body.path,
          src: body.src,
          canvas: body.canvas,
          ...(body.insert_mdx !== undefined ? { insertMdx: body.insert_mdx } : {}),
          ...(body.canvas_id !== undefined ? { canvasId: body.canvas_id } : {}),
          ...(body.original_hash !== undefined ? { originalHash: body.original_hash } : {}),
          ...(body.insert_after !== undefined ? { insertAfter: body.insert_after } : {}),
          ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            original_hash: result.original_hash,
            held_by: result.held_by,
          };
        }
        set.status = 201;
        return result.response;
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          src: t.String({ minLength: 1 }),
          canvas: t.Any(),
          insert_mdx: t.Optional(t.Boolean()),
          canvas_id: t.Optional(t.String()),
          original_hash: t.Optional(t.String()),
          insert_after: t.Optional(
            t.Object({
              source_range: t.Optional(
                t.Object({
                  start_offset: t.Number(),
                  end_offset: t.Number(),
                }),
              ),
              text_quote: t.Optional(t.String()),
            }),
          ),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .delete(
      "/api/canvas",
      async ({ query, set }) => {
        const result = await store.deleteCanvasSidecar({
          docPath: query.path,
          src: query.src,
          removeReference: query.remove_reference === "true",
          ...(query.canvas_id !== undefined ? { canvasId: query.canvas_id } : {}),
          ...(query.original_hash !== undefined ? { originalHash: query.original_hash } : {}),
          ...(query.session_id !== undefined ? { sessionId: query.session_id } : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            original_hash: result.original_hash,
            held_by: result.held_by,
          };
        }
        return result.response;
      },
      {
        query: t.Object({
          path: t.String({ minLength: 1 }),
          src: t.String({ minLength: 1 }),
          remove_reference: t.Optional(t.String()),
          canvas_id: t.Optional(t.String()),
          original_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
        }),
      },
    )

    // -- doc-relative sequence sidecars ----------------------------------------
    .put(
      "/api/sequence",
      async ({ body, set }) => {
        const result = await store.saveSequenceSidecar({
          docPath: body.path,
          src: body.src,
          sequence: body.sequence,
          ...(body.original_hash !== undefined ? { originalHash: body.original_hash } : {}),
          ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            original_hash: result.original_hash,
            held_by: result.held_by,
          };
        }
        return result.response;
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          src: t.String({ minLength: 1 }),
          original_hash: t.Optional(t.String()),
          sequence: t.Any(),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .post(
      "/api/sequence",
      async ({ body, set }) => {
        const result = await store.createSequenceSidecar({
          docPath: body.path,
          src: body.src,
          sequence: body.sequence,
          ...(body.original_hash !== undefined ? { originalHash: body.original_hash } : {}),
          ...(body.session_id !== undefined ? { sessionId: body.session_id } : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return {
            detail: result.detail,
            current_hash: result.current_hash,
            original_hash: result.original_hash,
            held_by: result.held_by,
          };
        }
        set.status = 201;
        return result.response;
      },
      {
        body: t.Object({
          path: t.String({ minLength: 1 }),
          src: t.String({ minLength: 1 }),
          sequence: t.Any(),
          original_hash: t.Optional(t.String()),
          session_id: t.Optional(t.String()),
        }),
      },
    )
    .delete(
      "/api/sequence",
      async ({ query, set }) => {
        const result = await store.deleteSequenceSidecar({
          docPath: query.path,
          src: query.src,
          ...(query.session_id !== undefined ? { sessionId: query.session_id } : {}),
        });
        if (!result.ok) {
          set.status = result.status;
          return { detail: result.detail, held_by: result.held_by };
        }
        return result.response;
      },
      {
        query: t.Object({
          path: t.String({ minLength: 1 }),
          src: t.String({ minLength: 1 }),
          session_id: t.Optional(t.String()),
        }),
      },
    )

    // -- SSE change events ------------------------------------------------------
    .get("/api/events", async function* () {
      const queue: DocsChangeEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = store.subscribeChanges((event) => {
        queue.push(event);
        wake?.();
      });

      try {
        // First frame flushes the headers IMMEDIATELY — the response body
        // (and with it the status/headers) isn't sent until the generator's
        // first yield, and a quiet stream would otherwise leave EventSource
        // stuck CONNECTING (ERR_EMPTY_RESPONSE reconnect loop). Named events
        // ("connected"/"keepalive") don't fire `onmessage`, so the client's
        // JSON parsing only ever sees real change events.
        yield sse({ event: "connected", data: "ok" });
        while (true) {
          if (queue.length === 0) {
            // Wait for the next published event, but wake every 30s to emit
            // a keepalive so idle connections aren't reaped by
            // intermediaries (and dead sockets get detected server-side).
            let keepaliveTimer: ReturnType<typeof setTimeout> | undefined;
            const woke = await new Promise<boolean>((resolvePromise) => {
              wake = () => resolvePromise(true);
              keepaliveTimer = setTimeout(() => resolvePromise(false), 30_000);
            });
            // When a published event wins the race, the 30s keepalive timer
            // is still pending — clear it so every loop iteration doesn't
            // leak another live timer for the rest of its window.
            clearTimeout(keepaliveTimer);
            wake = null;
            if (!woke) {
              yield sse({ event: "keepalive", data: "ok" });
              continue;
            }
          }
          while (queue.length > 0) {
            const event = queue.shift();
            if (event) {
              // Unnamed event -> EventSource `onmessage`; `sse()` JSON-
              // stringifies object data, matching the client's JSON.parse.
              yield sse({ data: event });
            }
          }
        }
      } finally {
        unsubscribe();
      }
    });
}
