/**
 * @codecaine-ai/docs-viewer — Effect UI read/edit surface for doc.json bundles.
 * A React host embeds the read surface through the one mount entry, "./react".
 *
 * Extracted from Spectre apps/frontend/src/components/docs (+ the React
 * block registry from lib/docs-model). Host integration happens through
 * ./client: a `DocsClient` (backend operations) and a `CanvasEmbedComponent`
 * (canvas rendering slot), both provided via `DocsClientProvider`. Without a
 * provider the components render read-only with a neutral "canvas embed
 * unavailable" card in place of canvas blocks.
 */

export * from "./client";
export * from "./annotate/annotations";
export * from "./render/bundle-src";
export * from "./render/doc-title";
export * from "./render/block-registry";
export * from "./annotate/docs-targeting";
export * from "./annotate/useTransientHighlights";

export {
  DocBlockRenderer,
  DocBlockRendererProps,
  DocBlockRendererEvents,
  type DocBlockSaveResult,
} from "./render/DocBlockRenderer";
export {
  default as Plannotator,
  type PlannotatorProps,
  type PlannotatorSelection,
} from "./annotate/Plannotator";
export {
  default as DocTargetingLayer,
  DOC_TARGETING_CSS,
  type DocTargetingLayerProps,
  type DocTargetingOptions,
  type DocTargetingCanvasIndex,
  type DocTargetingCreateAnnotationInput,
  type DocsAnnotationView,
} from "./annotate/doc-targeting-layer";
export { DocEditor, DocEditorProps, DocEditorEvents } from "./editor/DocEditor";
export { DocPeekPanel, type DocPeekPanelProps } from "./peek/DocPeekPanel";
export * from "./components/linked-panels";
export {
  DOC_REFERENCE_NAVIGATE_EVENT,
  DOC_PEEK_CLOSE_EVENT,
  type DocBundle,
  type DocReferenceNavigateDetail,
  type DocReferenceNavigateIntent,
  type DocPeekState,
  type DocPeekLoadState,
} from "./peek/peek-state";

export { PageTransition } from "./transitions/PageTransition";
