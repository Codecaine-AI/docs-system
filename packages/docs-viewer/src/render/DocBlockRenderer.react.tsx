"use client";

import { DocBlockRendererContent } from "./DocBlockRenderer";
import { makeDocBlockRendererEntry } from "./doc-block-entry.react";

export { DOC_SURFACE_TYPOGRAPHY_CLASSES } from "./block-classes";
export type { DocBlockSaveResult } from "./doc-block-view";
export type { DocBlockRendererProps } from "./doc-block-entry.react";

/**
 * The read renderer for a React host: the React mount entry
 * (doc-block-entry.react.tsx) over the block registry. It is what
 * `@codecaine-ai/docs-viewer/doc-block-renderer` and the package index export
 * while a React host remains. An Effect UI host declares `DocBlockRenderer`
 * of DocBlockRenderer.ts as a child.
 */
const DocBlockRenderer = makeDocBlockRendererEntry(DocBlockRendererContent);

export default DocBlockRenderer;
