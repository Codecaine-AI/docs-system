import { useId, useMemo, useRef } from "react";
import type { CanvasEmbedProps } from "@codecaine-ai/docs-viewer/client";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { useEffectUiMount } from "../../../../../../docs-viewer/src/effect-ui/react-mount";
import {
  StandaloneCanvasEmbed as StandaloneCanvasEmbedUi,
  StandaloneCanvasEmbedProps as StandaloneCanvasEmbedData,
} from "./index";

export type StandaloneCanvasEmbedProps = CanvasEmbedProps & {
  /** Authoring-only action; read/annotate surfaces keep the embed view-only. */
  showEditAction?: boolean;
  /** Static hosts may supply validated data and open the same Docs viewer. */
  initialDocument?: InteractiveCanvasDocument;
  initiallyOpen?: boolean;
  /** Published pages keep their existing preview outside this React root. */
  expansionSource?: HTMLElement;
  onViewerClose?: () => void;
};

/**
 * The React mount entry of the canvas embed, for the remaining React host
 * (docs-publish). It mounts the Effect UI `StandaloneCanvasEmbed` (index.ts)
 * in one `display: contents` element, so the embed's preview and viewer sit
 * in the host's layout as main's did. `onObjectSelect` makes the inline
 * viewer live (`selectable`), and receives each clicked object's id.
 *
 * An Effect UI host declares `StandaloneCanvasEmbed` of index.ts as a child.
 */
export function StandaloneCanvasEmbed({
  id,
  canvasId,
  src,
  title,
  view,
  onObjectSelect,
  showEditAction,
  initialDocument,
  initiallyOpen,
  expansionSource,
  onViewerClose,
}: StandaloneCanvasEmbedProps) {
  // The latest callbacks, read when the embed reports: a new callback identity re-renders nothing.
  const callbacks = useRef({ onObjectSelect, onViewerClose });
  callbacks.current = { onObjectSelect, onViewerClose };
  const selectable = onObjectSelect !== undefined;
  const props = useMemo(
    (): StandaloneCanvasEmbedData => ({ id, canvasId, src, title, view, showEditAction, selectable, initialDocument, initiallyOpen, expansionSource }),
    [id, canvasId, src, title, view, showEditAction, selectable, initialDocument, initiallyOpen, expansionSource],
  );
  const ref = useEffectUiMount({
    component: StandaloneCanvasEmbedUi,
    schema: StandaloneCanvasEmbedData,
    props,
    onEmit: (event) => {
      if (event._tag === "SelectedObject") callbacks.current.onObjectSelect?.(event.objectId);
      else callbacks.current.onViewerClose?.();
    },
    key: useId(),
  });
  return <div ref={ref} style={{ display: "contents" }} />;
}

