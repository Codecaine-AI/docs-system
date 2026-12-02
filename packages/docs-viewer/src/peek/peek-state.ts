/**
 * Pure state model for the doc-reference side peek (Notion-style right-docked
 * preview). DOM-free on purpose: the reducer below is the single source of
 * truth for what the panel shows, and DocPeekPanel.ts turns events and
 * load results into its actions. Unit tests exercise the reducer directly.
 */

import type { SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Schema } from "effect"

/**
 * The reference-chip navigation event. Dispatched on `document` by
 * `ReferenceChipView` (editor/menus/reference-node.tsx); consumed by
 * `DocPeekPanel` and by any host that wants to observe navigation directly.
 */
export const DOC_REFERENCE_NAVIGATE_EVENT = "spectre:doc-reference-navigate";

/**
 * Closes the side peek. A host that owns Escape (`hostOwnsEscape`) dispatches
 * it on `document` when its own Escape handling decides the peek is the top
 * layer, or when it opens competing docked UI.
 */
export const DOC_PEEK_CLOSE_EVENT = "spectre:doc-peek-close";

/**
 * The payload a peek load returns: the parsed doc.json and, when the backend
 * knows it, the document path for canvas-embed wiring. Same shape as
 * `DocsClient.getDocBundle`.
 */
export const DocBundle = Schema.Struct({
  doc: Schema.mutableKey(Schema.Unknown),
  documentPath: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type DocBundle = typeof DocBundle.Type

/**
 * "peek": open the target read-only in the side panel (plain click on a doc
 * ref). "navigate": the host should perform full navigation (Cmd/Ctrl-click
 * or source refs).
 */
export const DocReferenceNavigateIntent = Schema.Literals(["peek", "navigate"])
export type DocReferenceNavigateIntent = typeof DocReferenceNavigateIntent.Type

// Port note (S-STRUCT): DocReferenceNavigateDetail stays a TypeScript type: it uses the imported type SpectreRef.
/** `CustomEvent.detail` shape for `DOC_REFERENCE_NAVIGATE_EVENT`. */
export type DocReferenceNavigateDetail = {
  ref: SpectreRef;
  intent: DocReferenceNavigateIntent;
};

// Port note (S-ALIAS): DocPeekLoadState stays a TypeScript type: it uses the imported type DocDocument.
/** Loading progression for the peeked doc's content. */
export type DocPeekLoadState =
  | { status: "loading" }
  | { status: "loaded"; document: DocDocument; documentPath?: string }
  | { status: "error"; message: string };

// Port note (S-ALIAS): DocPeekState stays a TypeScript type: it uses the imported type SpectreRef.
/**
 * Panel state: closed, or open on a ref with its load progression. Opening
 * while already open REPLACES the peeked ref (Notion behavior — one panel,
 * latest click wins). Each open carries a request ID that no earlier open
 * of the same panel used.
 */
export type DocPeekState =
  | { open: false }
  | { open: true; ref: SpectreRef; requestId: number; load: DocPeekLoadState };

// Port note (S-ALIAS): DocPeekAction stays a TypeScript type: it uses the imported type SpectreRef.
export type DocPeekAction =
  | { type: "open"; ref: SpectreRef; requestId: number }
  | { type: "close" }
  | { type: "load-success"; requestId: number; document: DocDocument; documentPath?: string }
  | { type: "load-error"; requestId: number; message: string };

export const CLOSED_PEEK_STATE: DocPeekState = { open: false };

/** Load results can update only the request that started them. */
export function docPeekReducer(state: DocPeekState, action: DocPeekAction): DocPeekState {
  switch (action.type) {
    case "open":
      return {
        open: true,
        ref: action.ref,
        requestId: action.requestId,
        load: { status: "loading" },
      };
    case "close":
      return CLOSED_PEEK_STATE;
    case "load-success":
      if (!state.open || state.requestId !== action.requestId) return state;
      return {
        ...state,
        load: {
          status: "loaded",
          document: action.document,
          ...(action.documentPath !== undefined ? { documentPath: action.documentPath } : {}),
        },
      };
    case "load-error":
      if (!state.open || state.requestId !== action.requestId) return state;
      return { ...state, load: { status: "error", message: action.message } };
  }
}
