import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import type { SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import { Schema } from "effect"

/**
 * Docs-domain canvas sidecar links.
 *
 * The live @codecaine-ai/canvas schema no longer models a `links` field (it
 * was part of the old vendored canvas schema), but docs sidecar JSON written
 * by this system still carries it, and backlinks indexing / doc-move
 * rewriting read and rewrite it. These local types re-declare the persisted
 * shape so docs-index keeps its own contract with the sidecar bytes.
 *
 * NOTE (drift risk): the live canvas validator drops unknown fields when it
 * normalizes a document, so a canvas write that round-trips a sidecar through
 * `validateInteractiveCanvasDocument` (e.g. docs-server's canvas_apply_patch)
 * will strip `links` from the persisted file.
 */
export const CanvasDocLinkStatus = Schema.Literals(["resolved", "stale", "missing", "unresolved"])
export type CanvasDocLinkStatus = typeof CanvasDocLinkStatus.Type

// Port note (S-STRUCT): CanvasDocLink stays a TypeScript type: it uses the imported type SpectreRef.
export type CanvasDocLink = {
  id: string;
  objectId: string;
  /** Shared reference identity — same record as doc.json `reference` spans. */
  target: SpectreRef;
  status: CanvasDocLinkStatus;
  checkedAt?: string;
};

// Port note (S-STRUCT): CanvasDocumentWithLinks stays a TypeScript type: it intersects `InteractiveCanvasDocument`, which is not a struct of this file.
/** A canvas sidecar document as docs-index reads it: live schema + docs-domain links. */
export type CanvasDocumentWithLinks = InteractiveCanvasDocument & {
  links?: CanvasDocLink[];
};
