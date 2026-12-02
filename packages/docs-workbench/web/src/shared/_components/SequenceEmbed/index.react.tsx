import { useId, useMemo, useRef } from "react";
import type { SequenceEmbedProps } from "@codecaine-ai/docs-viewer/client";
import type { SequenceDocument } from "@codecaine-ai/sequence";
import { useEffectUiMount } from "../../../../../../docs-viewer/src/effect-ui/react-mount";
import {
  StandaloneSequenceEmbed as StandaloneSequenceEmbedUi,
  StandaloneSequenceEmbedProps as StandaloneSequenceEmbedData,
} from "./index";

export type StandaloneSequenceEmbedProps = SequenceEmbedProps & {
  /** Static hosts reuse this UI without a workbench transport. */
  initialDocument?: SequenceDocument;
  initiallyOpen?: boolean;
  /** Published pages keep their existing preview outside this React root. */
  expansionSource?: HTMLElement;
  onViewerClose?: () => void;
};

/**
 * The React mount entry of the sequence embed, for the remaining React host
 * (docs-publish). It mounts the Effect UI `StandaloneSequenceEmbed`
 * (index.ts) in one `display: contents` element, so the embed's preview and
 * dialog sit in the host's layout as main's did.
 *
 * An Effect UI host declares `StandaloneSequenceEmbed` of index.ts as a child.
 */
export function StandaloneSequenceEmbed({
  id,
  sequenceId,
  src,
  title,
  initialDocument,
  initiallyOpen,
  expansionSource,
  onViewerClose,
}: StandaloneSequenceEmbedProps) {
  // The latest callback, read when the viewer closes: a new callback identity re-renders nothing.
  const closed = useRef(onViewerClose);
  closed.current = onViewerClose;
  const props = useMemo(
    (): StandaloneSequenceEmbedData => ({ id, sequenceId, src, title, initialDocument, initiallyOpen, expansionSource }),
    [id, sequenceId, src, title, initialDocument, initiallyOpen, expansionSource],
  );
  const ref = useEffectUiMount({
    component: StandaloneSequenceEmbedUi,
    schema: StandaloneSequenceEmbedData,
    props,
    onEmit: () => closed.current?.(),
    key: useId(),
  });
  return <div ref={ref} style={{ display: "contents" }} />;
}

