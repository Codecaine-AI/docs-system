/**
 * Host-integration seam for @codecaine-ai/docs-viewer.
 *
 * The docs components own zero HTTP logic: everything they need from a
 * backend is expressed as the `DocsClient` interface below (method names and
 * shapes deliberately mirror Spectre's `lib/projects-api` functions the
 * components called before extraction), and canvas embedding is expressed as
 * the `CanvasEmbedComponent` slot (the prop surface of Spectre's
 * `CanvasSidecarEmbed`).
 *
 * An Effect UI host provides the client as the `DocsBackend` service:
 * `DocsBackend.layer(client)`, or `DocsBackend.layerStandalone` for a viewer
 * with no backend. A component never reads the service itself: the Command
 * that loads data captures it when its Layer is built (see peek/). Canvas and
 * sequence embeds reach an Effect UI renderer through `DocBlockRendererHost`
 * (render/doc-block-view.ts). A React host still wires both through
 * `DocsClientProvider` of client.react.tsx, which this module does not
 * import, so the "./client" subpath stays React-free.
 *
 * Mutation-capable methods are OPTIONAL on `DocsClient`: a read-only client
 * simply omits them and the components degrade gracefully (e.g. DocEditor
 * skips draft-lock acquire/heartbeat/release entirely when the client can't
 * provide them — the backend hash precondition remains the real safety net).
 * The same applies to read affordances beyond the tree: `getDocBundle` feeds
 * the doc-reference side peek (DocPeekPanel), and hosts that omit it get
 * plain full navigation from reference chips instead of an inline preview.
 */

import { Context, Layer } from "effect";

// ---------------------------------------------------------------------------
// Shared backend shapes (mirrored from Spectre lib/projects-api)
// ---------------------------------------------------------------------------

/** One node of the project docs tree (the `@`-mention picker's data source). */
export type DocsTreeNode = {
  name: string;
  path: string;
  /**
   * "bundle": a doc.json bundle folder — a selectable DOC whose `path` is a
   * docs-root-relative bundle path. May carry `children` when the bundle
   * folder nests other docs.
   */
  kind: "dir" | "file" | "bundle";
  children?: DocsTreeNode[];
};

/**
 * Draft-lock kind: which document type a lock is guarding (D22 — dumb TTL
 * locks, not CRDT merge, for concurrent doc/canvas editing).
 */
export type DraftLockKind = "doc" | "canvas";

export type DraftLockInfo = {
  sessionId: string;
  acquiredAt: string;
  expiresAt: string;
};

export type AcquireDraftLockResult =
  | { ok: true; lock: DraftLockInfo }
  | { ok: false; reason: "held-by-other"; heldBy: DraftLockInfo };

// ---------------------------------------------------------------------------
// DocsClient
// ---------------------------------------------------------------------------

export interface DocsClient {
  /**
   * Loads the project docs tree for the editor's `@`-mention / reference
   * picker. Called only while the picker is open. Honour `signal` if you can;
   * the picker ignores late results either way. Read-only — every client
   * should provide it; the picker shows an empty list when no client is
   * provided at all.
   */
  getDocsTree(projectId: string, options?: { signal?: AbortSignal }): Promise<{ tree: DocsTreeNode[] }>;

  /**
   * Loads the parsed doc.json payload for a docs-root-relative bundle path,
   * or null when no such bundle exists. This is the side peek's data seam
   * (see ./peek): the host supplies the fetching, the viewer stays HTTP-free
   * and validates the payload itself before rendering. `documentPath`, when
   * the backend knows it, is forwarded to DocBlockRenderer for canvas-embed
   * wiring. OPTIONAL — without it, peek intents downgrade to full navigation.
   */
  getDocBundle?(
    projectId: string,
    path: string,
  ): Promise<{ doc: unknown; documentPath?: string } | null>;

  /**
   * Acquires a draft lock for a doc/canvas so only one session edits at a
   * time (D22). A conflict is surfaced as `{ ok: false, heldBy }`, never
   * thrown. OPTIONAL — omit on read-only clients; DocEditor then skips lock
   * management entirely.
   */
  acquireDraftLock?(
    projectId: string,
    path: string,
    kind: DraftLockKind,
    sessionId: string,
  ): Promise<AcquireDraftLockResult>;

  /** Renews a held draft lock before it expires. OPTIONAL (see acquire). */
  heartbeatDraftLock?(
    projectId: string,
    path: string,
    kind: DraftLockKind,
    sessionId: string,
  ): Promise<AcquireDraftLockResult>;

  /** Releases a held draft lock; idempotent. OPTIONAL (see acquire). */
  releaseDraftLock?(
    projectId: string,
    path: string,
    kind: DraftLockKind,
    sessionId: string,
  ): Promise<void>;
}

// ---------------------------------------------------------------------------
// Canvas embed slot
// ---------------------------------------------------------------------------

/**
 * Prop surface of the injected canvas embed — exactly the props Spectre's
 * `CanvasSidecarEmbed` exposes, so the host can pass that component (or any
 * stand-in) straight through.
 */
export type CanvasEmbedProps = {
  projectId?: string | null;
  documentPath?: string | null;
  canvasId?: string;
  /** Canvas sidecar src (already bundle-canonicalized by DocBlockRenderer). */
  src?: string;
  id: string;
  title?: string;
  /** Named container to crop the embedded viewer to (D4 view-cropping). */
  view?: string;
  /** Canvas-object click, for Plannotator canvas-object targeting. */
  onObjectSelect?: (objectId: string) => void;
};


// ---------------------------------------------------------------------------
// Sequence embed slot
// ---------------------------------------------------------------------------

/**
 * Prop surface of the injected sequence embed — mirrors `CanvasEmbedProps`,
 * so the host can pass its sequence viewer component (or any stand-in)
 * straight through.
 */
export type SequenceEmbedProps = {
  projectId?: string | null;
  documentPath?: string | null;
  sequenceId?: string;
  /** Sequence sidecar src (already bundle-canonicalized by DocBlockRenderer). */
  src?: string;
  id: string;
  title?: string;
};

// ---------------------------------------------------------------------------
// Effect UI: the DocsBackend service
// ---------------------------------------------------------------------------

/**
 * The host's DocsClient for Effect UI components, or null when the viewer
 * runs standalone. Provide it once near the root of the tree; the Commands
 * that read the backend capture it in their Layers.
 */
export class DocsBackend extends Context.Service<DocsBackend, {
  readonly client: DocsClient | null;
}>()("docs-viewer/DocsBackend") {
  /** A backend for `client`. */
  static readonly layer = (client: DocsClient | null): Layer.Layer<DocsBackend> => Layer.succeed(this, { client });
  /** No backend: reads degrade as they do with no DocsClient (peeks become full navigation). */
  static readonly layerStandalone: Layer.Layer<DocsBackend> = Layer.succeed(this, { client: null });
}

/** The neutral "embed unavailable" cards, drawn where no canvas or sequence renderer is wired. */
export { CanvasEmbedUnavailable, SequenceEmbedUnavailable } from "./render/embed-unavailable";
