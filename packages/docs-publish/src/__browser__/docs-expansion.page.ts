// The page of docs-expansion.browser.test.ts: a published article's static
// previews, and the viewers docs-expansion.ts opens over them, as viewers.js does.
import { loginFlow } from '@codecaine-ai/sequence';
import { listenerCounts, timerCount } from '../../../docs-viewer/src/effect-ui/testing/probes';
import { syntheticInteractiveCanvas } from '../../../docs-workbench/web/src/shared/_components/CanvasEmbed/synthetic-canvas';
import { openDiagram, openImage } from '../docs-expansion';

const preview = (id: string) => document.getElementById(id)!;
let closed: Array<string> = [];

const api = {
  bindDiagramLinks: async () => {
    for (const host of document.querySelectorAll<HTMLElement>('[data-docs-diagram]')) {
      const sidecar = host.dataset.docsDiagram === 'canvas' ? syntheticInteractiveCanvas : loginFlow;
      host.dataset.src = `data:application/json,${encodeURIComponent(JSON.stringify(sidecar))}`;
    }
    await import('../viewers');
  },
  openCanvas: () => openDiagram(syntheticInteractiveCanvas, 'canvas', 'Published canvas', undefined, () => { closed.push('canvas'); preview('canvas-preview').focus(); }, preview('canvas-preview')),
  openSequence: () => openDiagram(loginFlow, 'sequence', 'Published sequence', undefined, () => { closed.push('sequence'); preview('sequence-preview').focus(); }, preview('sequence-preview')),
  openImage: () => openImage(preview('image-preview')),
  closed: () => [...closed],
  reset: () => void (closed = []),
  holders: () => document.querySelectorAll('[data-docs-expansion]').length,
  /** The holder's element children that take up space: only the viewer may. */
  shownInHolder: () => [...document.querySelectorAll('[data-docs-expansion] > *')]
    .filter((element) => (element as HTMLElement).offsetParent !== null || getComputedStyle(element).position === 'fixed' && getComputedStyle(element).display !== 'none')
    .map((element) => element.hasAttribute('data-docs-viewer') ? 'viewer' : element.tagName.toLowerCase()),
  activeId: () => document.activeElement?.id ?? null,
  bodyOverflow: () => document.body.style.overflow,
  counts: () => ({ nodes: document.getElementsByTagName('*').length, connected: listenerCounts().connected, timers: timerCount() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;
