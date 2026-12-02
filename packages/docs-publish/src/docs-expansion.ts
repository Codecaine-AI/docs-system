import { BrowserHost } from '@effect/ui/html';
import type { InteractiveCanvasDocument } from '@codecaine-ai/canvas/schema';
import type { SequenceDocument } from '@codecaine-ai/sequence/schema';
import { Effect, Exit, Scope } from 'effect';
import { StandaloneCanvasEmbed } from '../../docs-workbench/web/src/shared/_components/CanvasEmbed';
import { StandaloneSequenceEmbed } from '../../docs-workbench/web/src/shared/_components/SequenceEmbed';
import { openImageViewer } from '../../docs-viewer/src/components/rich-text/image-viewer';

/**
 * Mounts one viewer in a new element at the end of the page. `onClosed`
 * closes its Scope and removes the element, then calls `onClose`.
 */
const openViewer = (mount: (holder: HTMLElement, onClosed: () => void) => Effect.Effect<unknown, never, Scope.Scope>, onClose?: () => void) => {
  const holder = window.document.createElement('div');
  // The embed draws its inline preview next to the viewer. The page keeps its
  // own static preview, so styles.css shows only the viewer ([data-docs-viewer]).
  holder.setAttribute('data-docs-expansion', '');
  window.document.body.append(holder);
  const scope = Scope.makeUnsafe('sequential');
  const close = () => queueMicrotask(() => {
    Effect.runFork(Scope.close(scope, Exit.void)).addObserver(() => { holder.remove(); onClose?.(); });
  });
  Effect.runFork(mount(holder, close).pipe(Scope.provide(scope)));
};

/**
 * Opens the Docs workbench's full-screen canvas or sequence viewer for a
 * published diagram, from its validated sidecar. The viewer grows out of
 * `expansionSource` and returns focus to it; `onClose` runs once it has closed.
 */
export function openDiagram(document: unknown, kind: string, title?: string, view?: string, onClose?: () => void, expansionSource?: HTMLElement) {
  const id = (document as {id?: string} | null)?.id ?? '';
  openViewer((holder, onClosed) => kind === 'canvas'
    ? BrowserHost.mountEffect(StandaloneCanvasEmbed, {id, initialDocument: document as InteractiveCanvasDocument, initiallyOpen: true, expansionSource, title, view}, holder, {
      head: false,
      onEmit: (event) => { if (event._tag === 'ClosedViewer') onClosed(); },
    })
    : BrowserHost.mountEffect(StandaloneSequenceEmbed, {id, initialDocument: document as SequenceDocument, initiallyOpen: true, expansionSource, title}, holder, {
      head: false,
      onEmit: () => onClosed(),
    }), onClose);
}

/** Opens docs-viewer's image viewer for a published image's `[data-docs-image-expand]` button. */
export function openImage(expansionSource: HTMLElement) {
  openImageViewer(expansionSource);
}
