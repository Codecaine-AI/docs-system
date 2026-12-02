// The inline-to-viewer motion of the full-screen viewers (the image, HTML,
// canvas and sequence viewers), with no framework: a Mount holds one
// `ViewerMotion` for as long as its element lives and calls `cancel` in its
// finalizer. AnimateViewer (useViewerMotion.ts) is the Mount for hosts.
// No @effect/ui import, so the DOM reads here are plain module code.

/**
 * Full-screen viewers open non-modal, so the host page around them (a sidebar,
 * tabs) stays usable. They fill the host's viewer area: the CSS property
 * `--docs-viewer-inset` (an `inset` value, default 0, the whole window).
 * An open viewer carries `data-docs-viewer`, so a host can lift its own
 * chrome over it only while one is open.
 */

export type ViewerCloseOptions = {
  /** The element inside the viewer that shows what the preview shows: the image or the diagram. */
  content?: HTMLElement | null | undefined;
  /** Where `content` lands: the image or diagram inside the preview. Defaults to the preview. */
  target?: HTMLElement | null | undefined;
  /**
   * Width over height of what `content` draws, when it draws it centered and
   * fitted inside a larger box (a canvas stage). The part of `content` that
   * lands on `target` is then that fitted box, not all of `content`.
   */
  contentAspect?: number | undefined;
};

export const CLOSE_MS = 240;

export interface ViewerMotion {
  /** Remembers where the inline preview is, for `animateOpen`. */
  readonly captureOrigin: (element: HTMLElement | null) => void;
  /** The preview's box that `captureOrigin` saw last. */
  readonly origin: () => DOMRect | null;
  /** Grows the viewer out of the captured preview box. */
  readonly animateOpen: (viewer: HTMLElement | null) => void;
  /**
   * Shrinks the viewer back onto the inline preview, then calls `finish`.
   * With `content` (the image or diagram the viewer shows), the content lands
   * on `target` (the same thing in the preview), while the viewer's header,
   * background and other chrome fade out. The content then fades into the
   * preview under it, so no frame of the viewer stays on screen at the end.
   * Without `content`, the whole viewer lands on the preview and fades out.
   */
  readonly animateClose: (
    viewer: HTMLElement | null,
    preview: HTMLElement | null,
    finish: () => void,
    options?: ViewerCloseOptions,
  ) => void;
  /** Stops every running animation. A pending `finish` never runs. */
  readonly cancel: () => void;
}

/** Shared inline-to-viewer motion. The caller owns mounting, focus, and modal state. */
export function makeViewerMotion(): ViewerMotion {
  let origin: DOMRect | null = null;
  let animation: Animation | null = null;
  let fades: Animation[] = [];
  let closing = false;

  const cancel = () => {
    animation?.cancel();
    animation = null;
    for (const fade of fades) fade.cancel();
    fades = [];
    closing = false;
  };

  return {
    captureOrigin: (element) => {
      origin = element?.getBoundingClientRect() ?? null;
    },
    origin: () => origin,
    animateOpen: (viewer) => {
      cancel();
      if (!viewer || !origin || !canAnimate(viewer, origin)) return;
      const opening = viewer.animate([
        { transform: transformTo(viewer, origin) },
        { transform: "none" },
      ], { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      animation = opening;
      void opening.finished.then(() => {
        if (animation === opening) animation = null;
      }, () => {});
    },
    animateClose: (viewer, preview, finish, options = {}) => {
      if (closing) return;
      const currentTransform = viewer ? (viewer.ownerDocument.defaultView ?? window).getComputedStyle(viewer).transform : "none";
      cancel();
      const target = (options.target ?? preview)?.getBoundingClientRect();
      if (!viewer || !target || !canAnimate(viewer, target)) { finish(); return; }
      const content = options.content && viewer.contains(options.content) ? options.content : null;
      const from = content ? fitted(content.getBoundingClientRect(), options.contentAspect) : undefined;
      const landing = content && from && from.width > 0 && from.height > 0
        ? landContentOn(viewer, from, target)
        : transformTo(viewer, target);
      closing = true;
      const timing = { duration: CLOSE_MS, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" } as const;
      const shrinking = viewer.animate([
        { transform: currentTransform },
        { transform: landing },
      ], timing);
      animation = shrinking;
      fades = content
        ? [...fadeChrome(viewer, content), fadeOut(content, 0.6)]
        : [fadeOut(viewer, 0.4)];
      void shrinking.finished.then(() => {
        if (animation === shrinking) finish();
      }, () => {});
    },
    cancel,
  };
}

function canAnimate(viewer: HTMLElement, target: DOMRect): boolean {
  return typeof viewer.animate === "function" && viewer.offsetWidth > 0 && viewer.offsetHeight > 0
    && target.width > 0 && target.height > 0
    && !(viewer.ownerDocument.defaultView ?? window).matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Viewer elements use transform-origin: top left and viewport-aligned positioning. */
function transformTo(viewer: HTMLElement, target: DOMRect): string {
  const bounds = viewer.getBoundingClientRect();
  return `translate(${target.x - bounds.x}px, ${target.y - bounds.y}px) scale(${target.width / viewer.offsetWidth}, ${target.height / viewer.offsetHeight})`;
}

/**
 * The viewer transform that puts `content` (now at `from`) on `target`, with
 * one scale for both axes, centered in `target`, so the content never stretches.
 * With transform-origin top left, a point p moves to V + t + s * (p - V),
 * where V is the viewer's top left corner. Solve that for `from` to land on `target`.
 */
function landContentOn(viewer: HTMLElement, from: Rect, target: DOMRect): string {
  const bounds = viewer.getBoundingClientRect();
  const scale = Math.min(target.width / from.width, target.height / from.height);
  const left = target.x + (target.width - scale * from.width) / 2;
  const top = target.y + (target.height - scale * from.height) / 2;
  const x = left - bounds.x - scale * (from.x - bounds.x);
  const y = top - bounds.y - scale * (from.y - bounds.y);
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

type Rect = { x: number; y: number; width: number; height: number };

/** The centered box of `aspect` (width over height) that fits inside `box`. */
function fitted(box: DOMRect, aspect: number | undefined): Rect {
  if (!aspect || !(aspect > 0) || box.width <= 0 || box.height <= 0) return box;
  const width = Math.min(box.width, box.height * aspect);
  const height = width / aspect;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

/**
 * Fades everything in the viewer that is not `content`: each sibling on the
 * path from `content` up to the viewer fades out, and each box on that path
 * drops its background and its outline, so only the content is left to land on the preview.
 */
function fadeChrome(viewer: HTMLElement, content: HTMLElement): Animation[] {
  const fades: Animation[] = [];
  const timing = { duration: CLOSE_MS * 0.5, easing: "cubic-bezier(0, 0, 0.2, 1)", fill: "forwards" } as const;
  for (let node: HTMLElement = content; node !== viewer && node.parentElement; node = node.parentElement) {
    const box = node.parentElement;
    for (const sibling of Array.from(box.children)) {
      if (sibling !== node && sibling instanceof HTMLElement) fades.push(sibling.animate([{ opacity: 1 }, { opacity: 0 }], timing));
    }
    const style = (box.ownerDocument.defaultView ?? window).getComputedStyle(box);
    // A focused viewport draws a focus ring, so its outline fades with its background.
    fades.push(box.animate([
      { backgroundColor: style.backgroundColor, outlineColor: style.outlineColor },
      { backgroundColor: "transparent", outlineColor: "transparent" },
    ], timing));
  }
  return fades;
}

/** Fades `element` out over the last part of the close, from `start` (0 to 1) to the end. */
function fadeOut(element: HTMLElement, start: number): Animation {
  return element.animate([
    { opacity: 1, offset: 0 },
    { opacity: 1, offset: start },
    { opacity: 0, offset: 1 },
  ], { duration: CLOSE_MS, easing: "linear", fill: "forwards" });
}
