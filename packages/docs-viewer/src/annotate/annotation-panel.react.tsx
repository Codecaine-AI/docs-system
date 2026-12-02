// The React AnnotationPanel of @codecaine-ai/annotations/react, hosted in a plain element so
// the Effect UI Plannotator (Plannotator.ts) can mount it from a Mount. This module does not
// import @effect/ui.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AnnotationPanel, type AnnotationPanelProps } from "@codecaine-ai/annotations/react";
import type { AnnotationTarget } from "@codecaine-ai/docs-model/annotations-schema";

export type DocsAnnotationPanelProps = AnnotationPanelProps<AnnotationTarget>;

export interface RenderedAnnotationPanel {
  /** Renders the panel again with new props. */
  readonly update: (props: DocsAnnotationPanelProps) => void;
  readonly unmount: () => void;
}

/** Renders the panel into `node` at once, as a React root of its own. */
export function renderAnnotationPanel(node: HTMLElement, props: DocsAnnotationPanelProps): RenderedAnnotationPanel {
  const root = createRoot(node);
  const render = (next: DocsAnnotationPanelProps) =>
    flushSync(() => root.render(<AnnotationPanel<AnnotationTarget> {...next} />));
  render(props);
  return {
    update: render,
    unmount: () => root.unmount(),
  };
}
