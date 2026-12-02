/**
 * The React island of the canvas embed: the one place docs-workbench renders
 * canvas's React `InteractiveCanvasViewer`. The Effect UI embed (index.ts)
 * loads this module with a dynamic import inside its `RenderCanvasViewer`
 * mount, so React and the canvas package stay out of the app's entry chunk.
 *
 * No JSX (Vite needs no React plugin for it) and no @effect/ui import.
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { InteractiveCanvasViewer } from "@codecaine-ai/canvas";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { onBackendChange } from "@codecaine-ai/text-measure/browser";

export interface CanvasViewerIslandProps {
  readonly document: InteractiveCanvasDocument;
  readonly view?: string | undefined;
  /** The full-screen surface: pan, zoom and its controls. Off: the bare static preview. */
  readonly interactive: boolean;
  /** Object clicks are live and reported through `onObjectSelect`. */
  readonly selectable: boolean;
}

export interface CanvasViewerIsland {
  readonly update: (props: CanvasViewerIslandProps) => void;
  readonly unmount: () => void;
}

/**
 * Renders the bare viewer into `node` (React owns its children) and keeps it
 * there until `unmount`. Object clicks go to `onObjectSelect` while
 * `selectable`. Each text-measure backend switch (the bundled fonts arriving)
 * renders it again with a fresh document object, so the memoized viewer lays
 * its labels out again.
 */
export function renderCanvasViewer(
  node: HTMLElement,
  props: CanvasViewerIslandProps,
  onObjectSelect: (objectId: string) => void,
): CanvasViewerIsland {
  const root = createRoot(node);
  let current = props;
  let revision = 0;
  let laidOut: { readonly source: InteractiveCanvasDocument; readonly revision: number; readonly document: InteractiveCanvasDocument } | null = null;
  const render = () => {
    if (laidOut?.source !== current.document || laidOut.revision !== revision) {
      laidOut = { source: current.document, revision, document: revision === 0 ? current.document : { ...current.document } };
    }
    root.render(
      createElement(InteractiveCanvasViewer, {
        document: laidOut.document,
        view: current.view,
        bare: true,
        ...(current.interactive ? { interactive: true, wheelZoom: true } : {}),
        ...(current.selectable ? { onObjectSelect } : {}),
      }),
    );
  };
  const stopListening = onBackendChange(() => {
    revision += 1;
    render();
  });
  render();
  return {
    update: (next) => {
      current = next;
      render();
    },
    unmount: () => {
      stopListening();
      // A React host's commit can close the embed's Scope (the React mount
      // entry): React cannot unmount a root during another root's render.
      queueMicrotask(() => root.unmount());
    },
  };
}
