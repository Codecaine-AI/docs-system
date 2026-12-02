import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { getDocBlockDescriptor } from "../../../../../../../docs-viewer/src/render/block-registry";
import { blockTextRangeFromDomRange, type BlockTextRange } from "../../annotate-range";
import { cssEscape } from "../../dom";
import type { DocSelection, OverlayRect } from "../../types";
import { canvasBlockIdsForSrc, truncateLabelText } from "../../utils";

/**
 * The annotate surface's targeting, as native DOM code: the Plannotator
 * targeting UX of `@codecaine-ai/annotations`' `TrackTargets` (hover an
 * element -> a dotted ring glides to it with a floating label chip; click ->
 * the page pins the target; Cmd/Ctrl+drag text -> a text-range target),
 * bound to the doc's blocks and canvas objects. The TrackAnnotateTargets
 * mount runs it on the annotate container; it reports only state changes.
 */

/** What the targeting follows: the open page and its pinned target. */
export type TargetingInput = {
  readonly doc: DocDocument;
  readonly path: string;
  /** Blocks inside staged review regions: never targetable. */
  readonly stagedBlockIds: ReadonlySet<string>;
  /** The pinned target. While one is pinned the hover ring stands down. */
  readonly selection: DocSelection | null;
  /** Changes when the content under the rings may have moved: the selected ring is resolved again. */
  readonly resolveToken: string;
};

export type TargetingReport =
  | { readonly _tag: "Hover"; readonly hover: { readonly label: string; readonly rect: OverlayRect } | null }
  | { readonly _tag: "Selected"; readonly rect: OverlayRect | null }
  | { readonly _tag: "Drag"; readonly rect: OverlayRect | null }
  | { readonly _tag: "PickedBlock"; readonly blockId: string; readonly label: string }
  | { readonly _tag: "PickedRange"; readonly range: BlockTextRange };

/** Elements that are never targetable. */
const SKIP_SELECTOR = [
  "button",
  "textarea",
  "input",
  "select",
  '[contenteditable="true"]',
  "[data-annotation-ui]",
].join(", ");

const STAGED_SELECTOR = "[data-docs-staged-before], [data-docs-staged-after]";

type Resolved = { readonly elements: HTMLElement[]; readonly label: string; readonly blockId: string | null };

function rectsEqual(a: OverlayRect | null, b: OverlayRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

function sameElementList(a: ReadonlyArray<HTMLElement> | null, b: ReadonlyArray<HTMLElement> | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((element, index) => element === b[index]);
}

/** Union bounding rect of `elements`, in the content coordinates of the positioned `container`. */
function measureUnionRect(elements: ReadonlyArray<HTMLElement>, container: HTMLElement): OverlayRect | null {
  let top = Infinity;
  let left = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  let any = false;
  for (const element of elements) {
    if (!element.isConnected) continue;
    const rect = element.getBoundingClientRect();
    top = Math.min(top, rect.top);
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
    any = true;
  }
  if (!any) return null;
  const containerRect = container.getBoundingClientRect();
  return {
    top: top - containerRect.top + container.scrollTop,
    left: left - containerRect.left + container.scrollLeft,
    width: right - left,
    height: bottom - top,
  };
}

/** Bounding rect of the live DOM selection inside `container`: the geometry of the in-progress drag ring. */
function measureSelectionRect(selection: Selection | null, container: HTMLElement): OverlayRect | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) && !container.contains(range.endContainer)) return null;
  const rects: Array<Pick<DOMRect, "top" | "left" | "right" | "bottom">> = [];
  if (typeof range.getClientRects === "function") {
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.width > 0 || rect.height > 0) rects.push(rect);
    }
  }
  if (rects.length === 0 && typeof range.getBoundingClientRect === "function") {
    const rect = range.getBoundingClientRect();
    if (rect && (rect.width > 0 || rect.height > 0)) rects.push(rect);
  }
  if (rects.length === 0) return null;
  let top = Infinity;
  let left = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    top = Math.min(top, rect.top);
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  const containerRect = container.getBoundingClientRect();
  return {
    top: top - containerRect.top + container.scrollTop,
    left: left - containerRect.left + container.scrollLeft,
    width: right - left,
    height: bottom - top,
  };
}

/** The container plus every scrolling ancestor. */
function scrollListenTargets(container: HTMLElement): HTMLElement[] {
  const targets: HTMLElement[] = [container];
  const view = container.ownerDocument.defaultView;
  let node = container.parentElement;
  while (node) {
    if (view) {
      const style = view.getComputedStyle(node);
      if (/(auto|scroll|overlay)/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) targets.push(node);
    }
    node = node.parentElement;
  }
  return targets;
}

function nodeInsideSkip(node: Node, container: HTMLElement): boolean {
  const element = node instanceof HTMLElement ? node : node.parentElement;
  const hit = element?.closest(SKIP_SELECTOR);
  return !!hit && container.contains(hit);
}

/** Text ranges need Cmd (Ctrl elsewhere): annotate mode is the selector, and a plain drag pins nothing. */
const modifierHeld = (event: { metaKey: boolean; ctrlKey: boolean }) => event.metaKey || event.ctrlKey;

function hasSelectionIn(container: HTMLElement): boolean {
  const selection = container.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  const range = selection.getRangeAt(0);
  return container.contains(range.startContainer) || container.contains(range.endContainer);
}

/**
 * Resolves a hovered element to a target: a canvas object (hover chip only;
 * its click stays with the canvas embed, which reports the object), or a
 * block, labelled from the block registry with a text preview. Staged
 * review regions are not targetable.
 */
function resolveTarget(element: HTMLElement, input: TargetingInput): Resolved | null {
  const { doc } = input;
  if (element.closest(STAGED_SELECTOR)) return null;
  const canvasEl = element.closest<HTMLElement>("[data-canvas-object-id]");
  if (canvasEl) {
    const objectId = canvasEl.getAttribute("data-canvas-object-id");
    const embeddingId = canvasEl.closest<HTMLElement>("[data-block-id]")?.getAttribute("data-block-id");
    const embedding = embeddingId ? doc.blocks[embeddingId] : undefined;
    const src = embedding && embedding.type === "canvas" && typeof embedding.props?.src === "string" ? embedding.props.src : null;
    if (!objectId || !src) return null;
    return { elements: [canvasEl], label: `Canvas object ${objectId}`, blockId: null };
  }
  const blockEl = element.closest<HTMLElement>("[data-block-id]");
  const blockId = blockEl?.getAttribute("data-block-id");
  const block = blockId ? doc.blocks[blockId] : undefined;
  if (!blockEl || !blockId || !block) return null;
  if (input.stagedBlockIds.has(blockId)) return null;
  const typeLabel = getDocBlockDescriptor(block.type)?.label ?? block.type;
  const preview = truncateLabelText(blockEl.textContent ?? "");
  return { elements: [blockEl], label: preview ? `${typeLabel}: ${preview}` : typeLabel, blockId };
}

/** The pinned target's elements: its block, or its canvas object (falling back to the embedding canvas block). */
function resolveSelected(container: HTMLElement, input: TargetingInput): HTMLElement[] | null {
  const current = input.selection;
  if (!current) return null;
  if (current.kind === "block" || current.kind === "text-range") {
    const el = container.querySelector<HTMLElement>(`[data-block-id="${cssEscape(current.blockId)}"]`);
    return el ? [el] : null;
  }
  const objectId = current.objectId ?? current.connectionId;
  if (objectId) {
    const el = container.querySelector<HTMLElement>(`[data-canvas-object-id="${cssEscape(objectId)}"]`);
    if (el) return [el];
  }
  for (const embeddingId of canvasBlockIdsForSrc(input.doc, input.path, current.canvasSrc)) {
    const el = container.querySelector<HTMLElement>(`[data-block-id="${cssEscape(embeddingId)}"]`);
    if (el) return [el];
  }
  return null;
}

/**
 * Starts the targeting on `container` and returns its controls: `update`
 * with each new input, and `stop` to remove every listener. `report` gets
 * each change of the hover, selected and drag rings, and each pick.
 */
export function trackAnnotateTargets(
  container: HTMLElement,
  initial: TargetingInput,
  report: (report: TargetingReport) => void,
): { readonly update: (next: TargetingInput) => void; readonly stop: () => void } {
  const doc = container.ownerDocument;
  const view = doc.defaultView ?? window;
  let input = initial;
  let hover: { elements: HTMLElement[]; label: string } | null = null;
  let hoverRect: OverlayRect | null = null;
  let selectedElements: HTMLElement[] | null = null;
  let selectedRect: OverlayRect | null = null;
  let dragRect: OverlayRect | null = null;
  // The in-progress mouse drag: `modifier` records whether Cmd/Ctrl was held at ANY point of it.
  let drag: { modifier: boolean } | null = null;
  // A range released inside the container is followed by a click that must not pin a block.
  let rangeReleaseOwnsClick = false;
  let frame = 0;

  const suppressHover = () => input.selection !== null;

  const reportHover = () => {
    report({ _tag: "Hover", hover: hover && hoverRect ? { label: hover.label, rect: hoverRect } : null });
  };

  const setHover = (next: { elements: HTMLElement[]; label: string } | null) => {
    if (next === null && hover === null) return;
    hover = next;
    hoverRect = next ? measureUnionRect(next.elements, container) : null;
    reportHover();
  };

  const setDragRect = (next: OverlayRect | null) => {
    if (rectsEqual(dragRect, next)) return;
    dragRect = next;
    report({ _tag: "Drag", rect: next });
  };

  const measure = () => {
    const nextHover = hover ? measureUnionRect(hover.elements, container) : null;
    if (!rectsEqual(hoverRect, nextHover)) {
      hoverRect = nextHover;
      reportHover();
    }
    const nextSelected = selectedElements && selectedElements.length > 0 ? measureUnionRect(selectedElements, container) : null;
    if (!rectsEqual(selectedRect, nextSelected)) {
      selectedRect = nextSelected;
      report({ _tag: "Selected", rect: nextSelected });
    }
  };

  const schedule = () => {
    view.cancelAnimationFrame(frame);
    frame = view.requestAnimationFrame(measure);
  };

  /** Measures now, and once more on the next frame to catch late layout. */
  const measureNowAndLater = () => {
    measure();
    schedule();
  };

  const resolveSelection = () => {
    const next = resolveSelected(container, input);
    if (!sameElementList(selectedElements, next)) {
      selectedElements = next;
      measureNowAndLater();
    }
  };

  const emitRangeSelection = (releaseTarget: EventTarget | null) => {
    const selection = doc.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return;
    if (nodeInsideSkip(range.startContainer, container) || nodeInsideSkip(range.endContainer, container)) return;
    // An inside release can click the layer after the native selection is cleared.
    if (releaseTarget instanceof Node && container.contains(releaseTarget)) rangeReleaseOwnsClick = true;
    const rangeElement = range.commonAncestorContainer instanceof HTMLElement
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
    const mapped = rangeElement?.closest(STAGED_SELECTOR) ? null : blockTextRangeFromDomRange(range);
    if (mapped && input.doc.blocks[mapped.blockId] && !input.stagedBlockIds.has(mapped.blockId)) {
      report({ _tag: "PickedRange", range: mapped });
    }
    // Annotate mode annotates: once the range is read, the native selection has served its purpose.
    if (typeof selection.removeAllRanges === "function") selection.removeAllRanges();
  };

  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return;
    if (!(event.target instanceof Node) || !container.contains(event.target)) return;
    rangeReleaseOwnsClick = false;
    // A fresh press starts a fresh potential drag. Holding Cmd when the drag starts is enough.
    drag = { modifier: modifierHeld(event) };
    setDragRect(null);
  };

  const onMouseMove = (event: MouseEvent) => {
    // Live drag ring: while a modified drag runs and the selection is non-collapsed,
    // the ring tracks the selection and the hover affordance stands down.
    if (drag) {
      if (!drag.modifier) drag.modifier = modifierHeld(event);
      if (drag.modifier) {
        const rect = measureSelectionRect(doc.getSelection(), container);
        if (rect) {
          setDragRect(rect);
          setHover(null);
          return;
        }
        setDragRect(null);
      }
    }
    if (suppressHover()) return;
    const raw = event.target;
    if (!(raw instanceof HTMLElement) || !container.contains(raw)) return;
    if (raw.closest(SKIP_SELECTOR)) {
      setHover(null);
      return;
    }
    const resolved = resolveTarget(raw, input);
    if (!resolved || resolved.elements.length === 0) {
      setHover(null);
      return;
    }
    if (hover && hover.label === resolved.label && sameElementList(hover.elements, resolved.elements)) return;
    setHover({ elements: [...resolved.elements], label: resolved.label });
    schedule();
  };

  const onMouseLeave = () => setHover(null);

  const onClick = (event: MouseEvent) => {
    const raw = event.target;
    if (!(raw instanceof HTMLElement) || !container.contains(raw)) return;
    if (raw.closest(SKIP_SELECTOR)) return;
    if (event.detail > 0 && rangeReleaseOwnsClick) {
      rangeReleaseOwnsClick = false;
      event.preventDefault();
      return;
    }
    if (hasSelectionIn(container)) return;
    const resolved = resolveTarget(raw, input);
    if (!resolved || resolved.elements.length === 0) return;
    event.preventDefault();
    // Canvas-object clicks are pinned by the embed's own object select, which knows the object.
    if (resolved.blockId !== null) report({ _tag: "PickedBlock", blockId: resolved.blockId, label: resolved.label });
  };

  const onMouseUp = (event: MouseEvent) => {
    // The release always ends the drag (and retires the live ring).
    const ended = drag;
    drag = null;
    setDragRect(null);
    // The modifier counts if it was held at any point of the drag or on this release.
    if (!ended?.modifier && !modifierHeld(event)) return;
    emitRangeSelection(event.button === 0 ? event.target : null);
  };

  const onKeyUp = (event: KeyboardEvent) => {
    // Keyboard selections check the releasing keyup's modifier.
    if (!modifierHeld(event)) return;
    emitRangeSelection(null);
  };

  // A mouseup anywhere ends the drag: the pointer may be released outside the container.
  const clearDrag = () => {
    drag = null;
    setDragRect(null);
  };
  // A fresh pointer can click without a mousedown the layer saw (a touch tap).
  const clearCompanionClick = () => {
    rangeReleaseOwnsClick = false;
  };
  // A drag that starts inside and releases outside still reports its range.
  const completeDrag = (event: MouseEvent) => {
    const ended = drag;
    if (!ended) return;
    drag = null;
    setDragRect(null);
    if (!ended.modifier && !modifierHeld(event)) return;
    emitRangeSelection(event.button === 0 ? event.target : null);
  };

  const scrollTargets = scrollListenTargets(container);
  container.addEventListener("mousedown", onMouseDown);
  container.addEventListener("mousemove", onMouseMove);
  container.addEventListener("mouseleave", onMouseLeave);
  container.addEventListener("click", onClick);
  container.addEventListener("mouseup", onMouseUp);
  container.addEventListener("keyup", onKeyUp);
  doc.addEventListener("pointerdown", clearCompanionClick, true);
  doc.addEventListener("mouseup", completeDrag);
  view.addEventListener("mouseup", clearDrag);
  view.addEventListener("resize", schedule);
  view.addEventListener("scroll", schedule, { passive: true });
  // Capture: `scroll` does not bubble, so descendant scrollers are caught here.
  container.addEventListener("scroll", schedule, { capture: true, passive: true });
  for (const target of scrollTargets) target.addEventListener("scroll", schedule, { passive: true });

  resolveSelection();

  return {
    update: (next) => {
      const previous = input;
      input = next;
      // A pinned target stands the hover down.
      if (next.selection !== null && hover !== null) setHover(null);
      if (
        next.resolveToken !== previous.resolveToken ||
        next.selection !== previous.selection ||
        next.doc !== previous.doc
      ) {
        resolveSelection();
      }
    },
    stop: () => {
      view.cancelAnimationFrame(frame);
      container.removeEventListener("mousedown", onMouseDown);
      container.removeEventListener("mousemove", onMouseMove);
      container.removeEventListener("mouseleave", onMouseLeave);
      container.removeEventListener("click", onClick);
      container.removeEventListener("mouseup", onMouseUp);
      container.removeEventListener("keyup", onKeyUp);
      doc.removeEventListener("pointerdown", clearCompanionClick, true);
      doc.removeEventListener("mouseup", completeDrag);
      view.removeEventListener("mouseup", clearDrag);
      view.removeEventListener("resize", schedule);
      view.removeEventListener("scroll", schedule);
      container.removeEventListener("scroll", schedule, { capture: true });
      for (const target of scrollTargets) target.removeEventListener("scroll", schedule);
    },
  };
}
