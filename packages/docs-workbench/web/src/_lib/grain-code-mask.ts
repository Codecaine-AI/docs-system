import { Schema } from "effect"

/**
 * Keep the fixed grain overlay off code and drawings. Only the painted
 * surfaces get holes, so surrounding prose, captions and controls keep grain.
 */

export const GrainHole = Schema.Struct({
  x: Schema.mutableKey(Schema.Number),
  y: Schema.mutableKey(Schema.Number),
  width: Schema.mutableKey(Schema.Number),
  height: Schema.mutableKey(Schema.Number)
})
export type GrainHole = typeof GrainHole.Type

const GRAIN_LAYER_SELECTOR = ".docs-grain-layer";
const VIEWER = "[data-docs-viewer]";
// Read, edit, callouts and side peek share .docs-markdown. The image viewer
// mounts under body, outside the page's [data-docs-content] wrapper.
const SURFACES = `[data-code-surface], [data-visual-surface], :is(.docs-markdown, [data-docs-content], ${VIEWER}) img`;
const SOLID = "linear-gradient(#000 0 0)";

function covers(outer: GrainHole, inner: GrainHole): boolean {
  return outer.x <= inner.x && outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;
}

/**
 * Mask declarations for the grain layer: a full layer minus the union of the
 * holes (`subtract` on the top layer, `add` between the holes). Null when
 * there are no holes, so the mask can be dropped entirely.
 */
export function grainMaskDeclarations(holes: readonly GrainHole[]): Record<string, string> | null {
  const visible: GrainHole[] = [];
  for (const hole of holes) {
    if (!(hole.width > 0 && hole.height > 0)) continue;
    // DOM order puts outer surfaces first. A nested surface may extend
    // outside its parent, so only discard fully covered rectangles.
    if (visible.some((outer) => covers(outer, hole))) continue;
    visible.push(hole);
  }
  if (visible.length === 0) return null;
  const px = (value: number) => `${Math.round(value * 100) / 100}px`;
  return {
    "mask-image": [SOLID, ...visible.map(() => SOLID)].join(", "),
    "mask-size": ["100% 100%", ...visible.map((hole) => `${px(hole.width)} ${px(hole.height)}`)].join(", "),
    "mask-position": ["0 0", ...visible.map((hole) => `${px(hole.x)} ${px(hole.y)}`)].join(", "),
    "mask-repeat": "no-repeat",
    "mask-composite": ["subtract", ...visible.map(() => "add")].join(", "),
  };
}

/** Intersection of two rects; zero-size when they do not overlap. */
export function intersectRect(a: GrainHole, b: GrainHole): GrainHole {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function toHole(rect: DOMRect): GrainHole {
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/** Clip to the scrollport, excluding borders and scrollbars, even during viewer scale transforms. */
function clipToPort(bounds: GrainHole, node: Element, style: CSSStyleDeclaration): GrainHole {
  const clipX = style.overflowX !== "visible";
  const clipY = style.overflowY !== "visible";
  if (!clipX && !clipY) return bounds;
  const rect = node.getBoundingClientRect();
  const scaleX = node instanceof HTMLElement && node.offsetWidth ? rect.width / node.offsetWidth : 1;
  const scaleY = node instanceof HTMLElement && node.offsetHeight ? rect.height / node.offsetHeight : 1;
  return intersectRect(bounds, {
    x: clipX ? rect.left + node.clientLeft * scaleX : bounds.x,
    y: clipY ? rect.top + node.clientTop * scaleY : bounds.y,
    width: clipX ? node.clientWidth * scaleX : bounds.width,
    height: clipY ? node.clientHeight * scaleY : bounds.height,
  });
}

/** A fixed viewer obscures previews beneath its header and margins, even while growing or shrinking. */
function outsideViewer(hole: GrainHole, viewer: GrainHole): GrainHole[] {
  const overlap = intersectRect(hole, viewer);
  if (!overlap.width || !overlap.height) return [hole];
  const right = overlap.x + overlap.width;
  const bottom = overlap.y + overlap.height;
  return [
    { ...hole, height: overlap.y - hole.y },
    { ...hole, y: bottom, height: hole.y + hole.height - bottom },
    { ...overlap, x: hole.x, width: overlap.x - hole.x },
    { ...overlap, x: right, width: hole.x + hole.width - right },
  ];
}

function surfaceHoles(surfaces: readonly Element[], viewer: Element | null): GrainHole[] {
  const viewport = { x: 0, y: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
  // Share ancestor reads across visible surfaces, never across frames. A fixed
  // viewer escapes the page scroller but still clips its own pan/zoom area.
  const clips = new Map<Element, GrainHole>();
  const clipForChildren = (node: Element | null): GrainHole => {
    if (!node || node === document.body) return viewport;
    const cached = clips.get(node);
    if (cached) return cached;
    const style = getComputedStyle(node);
    const bounds = style.position === "fixed" ? viewport : clipForChildren(node.parentElement);
    const clip = clipToPort(bounds, node, style);
    clips.set(node, clip);
    return clip;
  };

  const visible = (node: Element) => node.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false;
  const cover = viewer && visible(viewer) ? toHole(viewer.getBoundingClientRect()) : null;
  const fullScreen = cover && covers(cover, viewport);
  const holes: GrainHole[] = [];
  for (const surface of surfaces) {
    const behindViewer = cover && !viewer?.contains(surface);
    if (fullScreen && behindViewer) continue;
    let hole = intersectRect(toHole(surface.getBoundingClientRect()), viewport);
    if (!hole.width || !hole.height || !visible(surface)) continue;
    if (getComputedStyle(surface).position !== "fixed") {
      hole = intersectRect(hole, clipForChildren(surface.parentElement));
    }
    if (!hole.width || !hole.height) continue;
    if (behindViewer) holes.push(...outsideViewer(hole, cover));
    else holes.push(hole);
  }
  return holes;
}

type Mask = ReturnType<typeof grainMaskDeclarations>;

function applyMask(layer: HTMLElement, declarations: Mask, previous?: Mask): void {
  for (const property of ["mask-image", "mask-size", "mask-position", "mask-repeat", "mask-composite"]) {
    const value = declarations?.[property];
    // CSSOM normalizes gradients and positions. Comparing source values avoids
    // reparsing all the gradients on a scroll where only the positions moved.
    if (previous !== undefined && previous?.[property] === value) continue;
    if (value) layer.style.setProperty(property, value);
    else layer.style.removeProperty(property);
  }
}

/** Starts tracking; returns a stop function. Safe to call once at startup. */
export function installGrainCodeMask(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  let layer: HTMLElement | null = null;
  let viewer: Element | null = null;
  let surfaces: Element[] = [];
  let observed = new Set<Element>();
  let mask: Mask | undefined;
  let frame = 0;
  let dirty = true;
  let checkMotion = true;
  let viewerAction = false;
  let motion: Animation[] = [];
  const listeners = new AbortController();
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);

  // Scrolling and panning reuse the same nodes. Resize the mask when a
  // wrapper reflows, even if the drawing itself keeps its size.
  function refresh() {
    dirty = false;
    const next = document.querySelector<HTMLElement>(GRAIN_LAYER_SELECTOR);
    if (layer !== next) {
      if (layer) applyMask(layer, null);
      layer = next;
      mask = undefined;
    }
    surfaces = layer ? Array.from(document.querySelectorAll(SURFACES)) : [];
    viewer = layer ? document.querySelector(VIEWER) : null;
    const nodes = new Set<Element>();
    for (const surface of surfaces) {
      for (let node: Element | null = surface; node && !nodes.has(node); node = node.parentElement) {
        nodes.add(node);
        if (!observed.has(node)) resize?.observe(node);
      }
    }
    for (const node of observed) if (!nodes.has(node)) resize?.unobserve(node);
    observed = nodes;
  }

  function update() {
    frame = 0;
    if (dirty) refresh();
    if (!surfaces.length) motion = [];
    if (!layer) return;

    // ViewerMotion uses Element.animate(), which emits no CSS animation
    // events. Follow only finite motion on surfaces or their ancestors.
    if (checkMotion && surfaces.length) {
      motion = (document.getAnimations?.() ?? []).filter(({ effect }) =>
        effect instanceof KeyframeEffect && effect.target && observed.has(effect.target) &&
        Number.isFinite(effect.getComputedTiming().endTime));
      // Close handlers may start the animation in the next render frame.
      checkMotion = viewerAction;
      viewerAction = false;
    }
    const next = surfaces.length ? grainMaskDeclarations(surfaceHoles(surfaces, viewer)) : null;
    applyMask(layer, next, mask);
    mask = next;
    if (surfaces.length && (checkMotion || motion.some((a) => a.playState === "running" && a.playbackRate !== 0))) schedule();
  }

  function schedule() {
    if (!frame && !listeners.signal.aborted) frame = requestAnimationFrame(update);
  }
  function onMotion() {
    checkMotion = true;
    schedule();
  }
  function onViewerAction(event: Event) {
    if (!viewer || (event instanceof KeyboardEvent && event.key !== "Escape")) return;
    viewerAction = true;
    onMotion();
  }
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target === layer && record.attributeName === "style") continue;
      schedule();
      if (record.type === "childList" || record.attributeName === "class" || record.attributeName?.startsWith("data-")) {
        dirty = true;
        checkMotion = true;
        break;
      }
    }
  });
  mutations.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "style", "data-code-surface", "data-visual-surface", "data-docs-viewer",
      "data-docs-content", "data-code-panels", "data-theme", "hidden", "open", "width", "height"],
  });
  // A sibling can displace a surface without resizing any of its ancestors.
  const shifts = typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("layout-shift")
    ? new PerformanceObserver(schedule) : null;
  shifts?.observe({ type: "layout-shift" });
  const motionEvents = ["transitionstart", "transitionend", "transitioncancel", "animationstart", "animationend", "animationcancel"];
  const options = { capture: true, passive: true, signal: listeners.signal };
  for (const event of motionEvents) document.addEventListener(event, onMotion, options);
  document.addEventListener("click", onViewerAction, options);
  document.addEventListener("keydown", onViewerAction, options);
  document.addEventListener("load", schedule, options);
  document.addEventListener("loadedmetadata", schedule, options);
  document.fonts?.addEventListener("loadingdone", schedule, options);
  window.addEventListener("scroll", schedule, options);
  window.addEventListener("resize", schedule, options);
  schedule();

  return () => {
    listeners.abort();
    if (frame) cancelAnimationFrame(frame);
    mutations.disconnect();
    resize?.disconnect();
    shifts?.disconnect();
    if (layer) applyMask(layer, null);
    observed.clear();
    surfaces = [];
    motion = [];
    viewer = null;
    layer = null;
  };
}
