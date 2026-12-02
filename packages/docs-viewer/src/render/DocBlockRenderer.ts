import { getDocBlockDescriptor } from "./block-registry";
import { makeDocBlockRenderer, makeDocBlockRendererContent } from "./doc-block-view";

// Re-exported beside the renderer so hosts already importing this module
// (`@codecaine-ai/docs-viewer/doc-block-renderer` — the exports-map keys are
// frozen) can wrap it in the canonical doc-surface typography without a new
// entry point.
export { DOC_SURFACE_TYPOGRAPHY_CLASSES } from "./block-classes";
export {
  DocBlockRendererEvents,
  DocBlockRendererMessage,
  DocBlockRendererProps,
  type DocBlockRendererHost,
  type DocBlockSaveResult,
  type DocCanvasEmbed,
  type DocSequenceEmbed,
} from "./doc-block-view";

/**
 * The doc.json read surface over the block registry. An Effect UI host
 * declares it as a child: `DocBlockRenderer(h, { props, onEmit })`.
 */
export const DocBlockRenderer = makeDocBlockRenderer(getDocBlockDescriptor);

/**
 * The page's lanes with no element around them, for the React mount entry
 * (DocBlockRenderer.react.tsx), which renders the `<div data-doc-id>` itself.
 */
export const DocBlockRendererContent = makeDocBlockRendererContent(getDocBlockDescriptor);
