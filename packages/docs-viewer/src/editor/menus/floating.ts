import { posToDOMRect, type Editor } from "@tiptap/core";
import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
  type Middleware,
  type Placement,
  type ReferenceElement,
  type VirtualElement,
} from "@floating-ui/dom";

// The floating panels of the editor (slash menu, link editor, reference picker
// and the reference chip's tooltip) placed as main's `useFloating` placed them:
// `@floating-ui/dom`'s computePosition, kept current by `autoUpdate` while the
// panel lives, and written to the panel as `useFloating`'s `floatingStyles`
// (position absolute, left and top 0, a translate rounded to the device pixel
// ratio). A Mount on the panel calls `followFloating` and stops it when its
// Scope closes.

/** The middleware main's menus used: offset, flip and an 8px shift. */
export const menuMiddleware = (gap: number, fallbackPlacements?: ReadonlyArray<Placement>): Array<Middleware> => [
  offset(gap),
  flip(fallbackPlacements === undefined ? undefined : { fallbackPlacements: [...fallbackPlacements] }),
  shift({ padding: 8 }),
];

const ZERO_RECT = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 };

/**
 * A virtual reference at a document range of the editor, as the menus anchored
 * their panel at the typed trigger. happy-dom cannot measure ProseMirror coords,
 * so a failed measure gives the zero rect, as main did.
 */
export const rangeReference = (editor: Editor, range: () => { readonly from: number; readonly to: number }): VirtualElement => ({
  getBoundingClientRect: () => {
    try {
      const { from, to } = range();
      return posToDOMRect(editor.view, from, to);
    } catch {
      return ZERO_RECT;
    }
  },
});

const devicePixelRatio = (element: HTMLElement): number => element.ownerDocument.defaultView?.devicePixelRatio || 1;
const roundByDPR = (element: HTMLElement, value: number): number => {
  const ratio = devicePixelRatio(element);
  return Math.round(value * ratio) / ratio;
};

/** Writes `useFloating`'s `floatingStyles` for a position. */
const place = (floating: HTMLElement, x: number, y: number): void => {
  floating.style.position = "absolute";
  floating.style.left = "0px";
  floating.style.top = "0px";
  floating.style.transform = `translate(${roundByDPR(floating, x)}px, ${roundByDPR(floating, y)}px)`;
  if (devicePixelRatio(floating) >= 1.5) floating.style.willChange = "transform";
};

export interface FloatingOptions {
  readonly placement: Placement;
  readonly middleware: Array<Middleware>;
}

/**
 * Keeps `floating` placed against `reference` until the returned function runs.
 * `update` places it again now, such as after the reference range moved.
 */
export const followFloating = (
  reference: ReferenceElement,
  floating: HTMLElement,
  options: FloatingOptions,
): { readonly update: () => void; readonly stop: () => void } => {
  let live = true;
  place(floating, 0, 0);
  const update = () => {
    void computePosition(reference, floating, { placement: options.placement, middleware: options.middleware }).then(
      ({ x, y }) => {
        if (live) place(floating, x, y);
      },
    );
  };
  const cleanup = autoUpdate(reference, floating, update);
  return {
    update,
    stop: () => {
      live = false;
      cleanup();
    },
  };
};
