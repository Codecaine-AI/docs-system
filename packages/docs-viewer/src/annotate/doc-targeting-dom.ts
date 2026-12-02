// The native DOM work of the doc targeting layer (doc-targeting-layer.ts): hover and click
// targeting on the container, text-range capture, the annotation highlight marks, and the
// placement of the overlays, the toolbar and the popovers. The layer's Mounts call these, so
// a pointer move runs plain code and reports only a change of state.
//
// This module does not import @effect/ui: it is the one place that reads `window` and
// `document` for the layer.
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { getDocBlockDescriptor } from "../render/block-registry";
import { cn } from "../ui/cn";
import type { DocsAnchor, DocsTarget } from "./annotations";
import {
  blockTypeForElement,
  buildBlockDocsTarget,
  buildTextRangeDocsTarget,
  resolveDocsTargetElement,
  TARGET_SELECTOR,
  type DocsInteractionMode,
  type ResolvedDocsTarget,
} from "./docs-targeting";

/**
 * The minimal annotation shape the layer needs to paint highlight marks —
 * hosts' richer annotation records (Spectre's `DocsAnnotation`) are
 * structurally assignable.
 */
export interface DocsAnnotationView {
  id: string;
  /** `"delete"` renders the strikethrough treatment; anything else the change-request treatment. */
  intent: string;
  /** Only `"queued"` (or the currently selected id) renders a mark. */
  status: string;
  document_path: string;
  anchor: DocsAnchor;
}

export type DocTargetingCanvasIndex = Record<
  string,
  { objectIds: ReadonlySet<string>; connectionIds: ReadonlySet<string> }
>;

function normalizedText(value: string | undefined | null): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function hasNonCollapsedSelectionInRoot(root: HTMLElement): boolean {
  const selection = root.ownerDocument.defaultView?.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;

  for (let index = 0; index < selection.rangeCount; index++) {
    const range = selection.getRangeAt(index);
    if (
      root.contains(range.startContainer) ||
      root.contains(range.endContainer) ||
      range.commonAncestorContainer.contains(root)
    ) {
      return true;
    }
  }

  return false;
}

/** Drops the document's text selection, as the toolbar and popovers do when they close. */
export function clearDocumentSelection(): void {
  if (typeof window === "undefined") return;
  window.getSelection()?.removeAllRanges();
}

function cssEscape(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/"/g, '\\"');
}

function getRenderedTargets(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TARGET_SELECTOR));
}

function rangeFromTextOffsets(root: HTMLElement, start: number, end: number): Range | null {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let charCount = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  let node: Text | null;

  while ((node = walker.nextNode() as Text | null)) {
    const length = node.textContent?.length ?? 0;
    if (!startNode && charCount + length > start) {
      startNode = node;
      startOffset = start - charCount;
    }
    if (startNode && charCount + length >= end) {
      endNode = node;
      endOffset = end - charCount;
      break;
    }
    charCount += length;
  }

  if (!startNode || !endNode) return null;
  const range = doc.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

function normalizedTextWithMap(value: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let inWhitespace = false;

  for (let index = 0; index < value.length; index++) {
    const char = value[index]!;
    if (/\s/.test(char)) {
      if (!inWhitespace) {
        text += " ";
        map.push(index);
        inWhitespace = true;
      }
      continue;
    }
    text += char;
    map.push(index);
    inWhitespace = false;
  }

  let start = 0;
  let end = text.length;
  while (start < end && text[start] === " ") start++;
  while (end > start && text[end - 1] === " ") end--;

  return {
    text: text.slice(start, end),
    map: map.slice(start, end),
  };
}

function findTextRange(root: HTMLElement, quote: string): Range | null {
  if (!quote) return null;

  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    const text = node.textContent ?? "";
    const index = text.indexOf(quote);
    if (index >= 0) {
      const range = doc.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + quote.length);
      return range;
    }
  }

  const fullText = root.textContent ?? "";
  const directIndex = fullText.indexOf(quote);
  if (directIndex >= 0) {
    return rangeFromTextOffsets(root, directIndex, directIndex + quote.length);
  }

  const haystack = normalizedTextWithMap(fullText);
  const needle = normalizedTextWithMap(quote).text;
  const normalizedIndex = haystack.text.indexOf(needle);
  if (!needle || normalizedIndex < 0) return null;
  const originalStart = haystack.map[normalizedIndex]!;
  const originalEnd = haystack.map[normalizedIndex + needle.length - 1]! + 1;
  return rangeFromTextOffsets(root, originalStart, originalEnd);
}

function createTextRange(element: HTMLElement): Range | null {
  const doc = element.ownerDocument;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let firstNode: Text | null = null;
  let lastNode: Text | null = null;
  let node: Text | null;

  while ((node = walker.nextNode() as Text | null)) {
    if (!firstNode) firstNode = node;
    lastNode = node;
  }

  if (!firstNode || !lastNode) return null;
  const range = doc.createRange();
  range.setStart(firstNode, 0);
  range.setEnd(lastNode, lastNode.length);
  return range;
}

function unwrapAnnotationMarks(root: HTMLElement) {
  root.querySelectorAll("mark[data-docs-annotation-id]").forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  });
}

function wrapRangeWithAnnotation(
  range: Range,
  annotation: DocsAnnotationView,
  isFocused: boolean,
): HTMLElement[] {
  const textNodes: Array<{ node: Text; start: number; end: number }> = [];
  const ancestor =
    range.commonAncestorContainer.nodeType === Node.TEXT_NODE
      ? range.commonAncestorContainer.parentNode
      : range.commonAncestorContainer;
  if (!ancestor) return [];

  const doc = ancestor.ownerDocument ?? document;
  const walker = doc.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT);
  let node: Text | null;
  let inRange = false;

  while ((node = walker.nextNode() as Text | null)) {
    if (node === range.startContainer) {
      inRange = true;
      const start = range.startOffset;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (end > start) textNodes.push({ node, start, end });
      if (node === range.endContainer) break;
      continue;
    }

    if (node === range.endContainer) {
      if (inRange && range.endOffset > 0) {
        textNodes.push({ node, start: 0, end: range.endOffset });
      }
      break;
    }

    if (inRange && node.length > 0) {
      textNodes.push({ node, start: 0, end: node.length });
    }
  }

  const marks: HTMLElement[] = [];
  textNodes.reverse().forEach(({ node, start, end }) => {
    const nodeRange = doc.createRange();
    nodeRange.setStart(node, start);
    nodeRange.setEnd(node, end);
    const mark = doc.createElement("mark");
    mark.dataset.docsAnnotationId = annotation.id;
    mark.dataset.docsAnnotationPrimaryId = annotation.id;
    mark.className = cn(
      "docs-annotation-mark",
      annotation.intent === "delete"
        ? "docs-annotation-delete"
        : "docs-annotation-change-request",
      isFocused && "docs-annotation-focused",
    );
    try {
      nodeRange.surroundContents(mark);
      marks.push(mark);
    } catch {
      // Ignore DOM ranges that cannot be safely wrapped.
    }
  });

  return marks;
}

function resolveAnnotationElement(
  annotation: DocsAnnotationView,
  root: HTMLElement,
): HTMLElement | null {
  const anchor = annotation.anchor;
  const target = anchor.target;
  const targets = getRenderedTargets(root);
  const blockIds = [
    anchor.block_id,
    target?.block_id,
    target?.element_id,
  ].filter((value): value is string => !!value);

  for (const blockId of blockIds) {
    const bySourceId = targets.find((element) => element.dataset.sourceId === blockId);
    if (bySourceId) return bySourceId;
    const byBlockId = targets.find((element) => element.dataset.blockId === blockId);
    if (byBlockId) return byBlockId;
  }

  const sourceRange = target?.source_range ?? anchor.source_range;
  if (sourceRange) {
    const exactSourceStart = targets.find(
      (element) => element.dataset.sourceStart === String(sourceRange.start_offset),
    );
    if (exactSourceStart) return exactSourceStart;

    const containingSourceRange = targets.find((element) => {
      const start = Number(element.dataset.sourceStart);
      const end = Number(element.dataset.sourceEnd);
      return (
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        start <= sourceRange.start_offset &&
        end >= sourceRange.end_offset
      );
    });
    if (containingSourceRange) return containingSourceRange;
  }

  const quote = normalizedText(target?.text_quote ?? anchor.text_quote);
  if (!quote) return null;
  const blockType = target?.block_type ?? anchor.target_kind;
  const typedTargets = blockType
    ? targets.filter((element) => blockTypeForElement(element) === blockType)
    : targets;
  const exactQuote = typedTargets.find(
    (element) => normalizedText(element.textContent) === quote,
  );
  if (exactQuote) return exactQuote;
  const containingQuote = typedTargets.find((element) =>
    normalizedText(element.textContent).includes(quote),
  );
  if (containingQuote) return containingQuote;
  return targets.find((element) => normalizedText(element.textContent).includes(quote)) ?? null;
}

function rangeForAnnotation(
  annotation: DocsAnnotationView,
  root: HTMLElement,
): Range | null {
  const element = resolveAnnotationElement(annotation, root);
  if (annotation.anchor.target?.kind === "block" && element) {
    return createTextRange(element);
  }
  const quote = annotation.anchor.target?.text_quote ?? annotation.anchor.text_quote;
  const scopedRange = element ? findTextRange(element, quote) : null;
  return scopedRange ?? findTextRange(root, quote);
}

function titleCaseTargetKind(raw: string): string {
  return raw
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

/** The selected ring's chip text: the block registry label in bundle mode, else the title-cased kind. */
export function targetKindLabel(
  target: ResolvedDocsTarget,
  doc?: DocDocument | null,
): string {
  const raw =
    target.anchor.target?.block_type ??
    target.anchor.target_kind ??
    target.label.split(":")[0] ??
    "Target";
  if (doc) {
    // Bundle mode: prefer the block registry descriptor's human label
    // ("Paragraph", "Agent Contract", ...) when the block type is a block type.
    const descriptor = getDocBlockDescriptor(raw);
    if (descriptor) return descriptor.label;
  }
  return titleCaseTargetKind(raw);
}

/** The canvas-insert popover's starting title. */
export function defaultCanvasTitle(anchor: DocsAnchor): string {
  const raw =
    anchor.target?.label ??
    anchor.text_quote ??
    "New Diagram";
  const cleaned = raw
    .replace(/^(heading|paragraph|list item|selected text|canvas|wireframe-region):\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "New Diagram";
  const title = cleaned.length > 42 ? cleaned.slice(0, 39).trimEnd() : cleaned;
  return /diagram|flow|canvas/i.test(title) ? title : `${title} Diagram`;
}

function truncateLabelText(text: string, max = 42): string {
  const normalized = normalizedText(text);
  return normalized.length > max ? `${normalized.slice(0, max - 1)}...` : normalized;
}

/**
 * Bundle-mode decoration: when the resolved element is a `[data-block-id]`
 * block type wrapper whose block exists in the doc, rewrite the target's label
 * with the block registry descriptor ("Paragraph: ...") and carry the real
 * block id in the anchor. Blocks missing from the doc (dangling wrappers)
 * pass through undecorated.
 */
function decorateBundleTarget(
  target: ResolvedDocsTarget,
  doc: DocDocument,
): ResolvedDocsTarget {
  const wrapper = target.element.closest("[data-block-id]");
  const blockId =
    wrapper instanceof HTMLElement ? (wrapper.dataset.blockId ?? null) : null;
  const block = blockId ? doc.blocks[blockId] : undefined;
  if (!blockId || !block) return target;

  const descriptor = getDocBlockDescriptor(block.type);
  const typeLabel = descriptor?.label ?? block.type;
  const text = truncateLabelText(target.element.textContent ?? "");
  const label = text ? `${typeLabel}: ${text}` : typeLabel;

  return {
    ...target,
    label,
    anchor: {
      ...target.anchor,
      block_id: blockId,
      ...(target.anchor.target
        ? {
            target: {
              ...target.anchor.target,
              label,
              block_id: blockId,
              block_type: block.type,
            },
          }
        : {}),
    },
  };
}

function resolveCanvasObjectElement(
  rawTarget: EventTarget | null,
  root: HTMLElement,
): HTMLElement | null {
  if (!(rawTarget instanceof Element)) return null;
  const element = rawTarget.closest("[data-canvas-object-id]");
  if (!element || !root.contains(element)) return null;
  return element as HTMLElement;
}

/** What the container's tracker reads: the layer's props and the state it must not fight. */
export interface DocTargetTrackerArgs {
  readonly mode: DocsInteractionMode;
  readonly content?: string | null | undefined;
  readonly contentHash?: string | null | undefined;
  readonly documentPath: string;
  readonly document?: DocDocument | null | undefined;
  readonly canvasIndex?: DocTargetingCanvasIndex | null | undefined;
  /** A toolbar or popover is open: hover targeting pauses. */
  readonly blocked: boolean;
  /** The hovered element the layer shows now. */
  readonly hovered: HTMLElement | null;
  readonly annotations: ReadonlyArray<DocsAnnotationView>;
  readonly selectedAnnotationId?: string | null | undefined;
  /** A click on a highlight mark picks its annotation. */
  readonly selectsAnnotations: boolean;
  /** Add mode opens the canvas-insert popover. */
  readonly insertsCanvas: boolean;
  /** Controlled selected ring: undefined leaves the selection to clicks. */
  readonly selectedTargetId?: string | null | undefined;
  readonly resetToken?: unknown;
}

/** What the tracker reports. Each one is a change of the layer's state. */
export type DocTargetSignal =
  | { readonly _tag: "HoveredTarget"; readonly target: ResolvedDocsTarget | null }
  | { readonly _tag: "PickedTarget"; readonly target: ResolvedDocsTarget }
  | { readonly _tag: "PickedCanvasTarget"; readonly target: ResolvedDocsTarget }
  | { readonly _tag: "ClearedTextSelection" }
  | { readonly _tag: "ClickedAnnotation"; readonly annotation: DocsAnnotationView }
  | { readonly _tag: "ResolvedSelectedTarget"; readonly target: ResolvedDocsTarget | null }
  | { readonly _tag: "SwitchedDocument" }
  | { readonly _tag: "SwitchedMode" }
  | { readonly _tag: "ChangedResetToken" };

const canTarget = (args: DocTargetTrackerArgs) =>
  args.contentHash != null && (args.content != null || args.document != null);

function buildTargetForElement(element: HTMLElement, args: DocTargetTrackerArgs): ResolvedDocsTarget | null {
  const base = buildBlockDocsTarget(element, {
    content: args.content ?? "",
    documentPath: args.documentPath,
    contentHash: args.contentHash ?? "",
  });
  if (!base) return null;
  return args.document ? decorateBundleTarget(base, args.document) : base;
}

function buildCanvasObjectTarget(objectElement: HTMLElement, args: DocTargetTrackerArgs): ResolvedDocsTarget | null {
  if (!args.document) return null;
  const objectId = objectElement.getAttribute("data-canvas-object-id");
  if (!objectId) return null;
  const wrapper = objectElement.closest("[data-block-id]");
  const blockId =
    wrapper instanceof HTMLElement ? (wrapper.dataset.blockId ?? null) : null;

  // Dangling hint: only when the index is loaded and the object appears
  // in NO known canvas do we flag it as removed.
  let removed = false;
  if (args.canvasIndex) {
    const entries = Object.values(args.canvasIndex);
    removed =
      entries.length > 0 &&
      !entries.some(
        (sets) => sets.objectIds.has(objectId) || sets.connectionIds.has(objectId),
      );
  }

  const label = `canvas object: ${objectId}${removed ? " (removed)" : ""}`;
  const target: DocsTarget = {
    kind: "custom_element",
    label,
    block_id: blockId,
    block_type: "canvas-object",
    text_quote: label,
    source_range: null,
    element_id: objectId,
    element_type: "canvas-object",
  };
  return {
    element: objectElement,
    label,
    anchor: {
      document_path: args.documentPath,
      content_hash: args.contentHash ?? "",
      block_id: blockId,
      source_range: null,
      text_quote: label,
      context_before: "",
      context_after: "",
      target_kind: target.kind,
      target,
    },
  };
}

function resolveSelectedTarget(root: HTMLElement, args: DocTargetTrackerArgs): ResolvedDocsTarget | null {
  const id = args.selectedTargetId;
  if (!id) return null;
  const escaped = cssEscape(id);
  const element = root.querySelector(`[data-block-id="${escaped}"], [data-canvas-object-id="${escaped}"]`);
  if (!(element instanceof HTMLElement)) return null;
  return element.getAttribute("data-canvas-object-id") === id
    ? buildCanvasObjectTarget(element, args)
    : buildTargetForElement(element, args);
}

function paintAnnotationMarks(root: HTMLElement, args: DocTargetTrackerArgs) {
  unwrapAnnotationMarks(root);
  if (!args.content) return;
  const { annotations, documentPath, selectedAnnotationId } = args;
  const marks: HTMLElement[] = [];
  for (const annotation of annotations) {
    const isVisible = annotation.status === "queued" || annotation.id === selectedAnnotationId;
    const matchesDocument =
      annotation.document_path === documentPath || annotation.anchor.document_path === documentPath;
    if (!isVisible || !matchesDocument) continue;
    const range = rangeForAnnotation(annotation, root);
    if (range) marks.push(...wrapRangeWithAnnotation(range, annotation, annotation.id === selectedAnnotationId));
  }
  const focusedMark = marks.find((mark) => mark.dataset.docsAnnotationId === selectedAnnotationId);
  focusedMark?.scrollIntoView?.({ block: "center", behavior: "smooth" });
}

export interface DocTargetTracker {
  /** Takes the args of a new render. */
  readonly update: (args: DocTargetTrackerArgs) => void;
  /** Removes the listeners and the marks. */
  readonly dispose: () => void;
}

/**
 * Tracks hover, clicks and text selections on the targeting container, paints the annotation
 * marks and resolves a controlled selected ring. The listeners are native: a pointer move
 * reports only when the hovered element changes.
 */
export function trackDocTargets(
  root: HTMLElement,
  initial: DocTargetTrackerArgs,
  send: (signal: DocTargetSignal) => void,
): DocTargetTracker {
  let args = initial;
  let hovered = initial.hovered;

  const hover = (target: ResolvedDocsTarget | null) => {
    const element = target?.element ?? null;
    if (element === hovered) return;
    hovered = element;
    send({ _tag: "HoveredTarget", target });
  };

  const onMouseMove = (event: MouseEvent) => {
    if (args.mode !== "pinpoint" && args.mode !== "add") {
      hover(null);
      return;
    }
    if (!canTarget(args) || args.blocked) return;
    if (args.document) {
      const objectElement = resolveCanvasObjectElement(event.target, root);
      if (objectElement) {
        if (objectElement !== hovered) hover(buildCanvasObjectTarget(objectElement, args));
        return;
      }
    }
    const element = resolveDocsTargetElement(event.target, root);
    if (!element) {
      hover(null);
      return;
    }
    if (element !== hovered) hover(buildTargetForElement(element, args));
  };

  const onMouseLeave = () => hover(null);

  const pickAnnotation = (event: MouseEvent): boolean => {
    if (!args.selectsAnnotations) return false;
    if (!(event.target instanceof HTMLElement)) return false;
    if (hasNonCollapsedSelectionInRoot(root)) return false;
    const element = event.target.closest("[data-docs-annotation-primary-id]");
    if (!(element instanceof HTMLElement) || !root.contains(element)) return false;
    const annotationId = element.dataset.docsAnnotationPrimaryId;
    const annotation = args.annotations.find((item) => item.id === annotationId);
    if (!annotation) return false;
    event.preventDefault();
    event.stopPropagation();
    hovered = null;
    send({ _tag: "ClickedAnnotation", annotation });
    return true;
  };

  const onClick = (event: MouseEvent) => {
    if (pickAnnotation(event)) return;
    if (args.mode === "select") return;
    if (!canTarget(args)) return;
    if (args.mode === "add" && !args.insertsCanvas) return;
    if (hasNonCollapsedSelectionInRoot(root)) return;
    // Canvas objects have their own object-select click surface (the canvas
    // embed reports a properly resolved canvasSrc) — never override it with
    // the embedding block. Add mode inserts next to the embedding block.
    if (args.mode === "pinpoint" && args.document && resolveCanvasObjectElement(event.target, root)) return;
    const element = resolveDocsTargetElement(event.target, root);
    if (!element) return;
    const target = buildTargetForElement(element, args);
    if (!target) return;
    event.preventDefault();
    hovered = null;
    send(args.mode === "pinpoint" ? { _tag: "PickedTarget", target } : { _tag: "PickedCanvasTarget", target });
  };

  const captureSelection = () => {
    if (args.mode !== "select") return;
    if (!canTarget(args) || args.content == null) return;
    const selection = root.ownerDocument.defaultView?.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      send({ _tag: "ClearedTextSelection" });
      return;
    }
    const range = selection.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
      send({ _tag: "ClearedTextSelection" });
      return;
    }
    const target = buildTextRangeDocsTarget(selection, range, {
      content: args.content,
      root,
      documentPath: args.documentPath,
      contentHash: args.contentHash ?? "",
    });
    if (!target) {
      send({ _tag: "ClearedTextSelection" });
      return;
    }
    hovered = null;
    send({ _tag: "PickedTarget", target });
  };

  root.addEventListener("mousemove", onMouseMove);
  root.addEventListener("mouseleave", onMouseLeave);
  root.addEventListener("click", onClick);
  root.addEventListener("mouseup", captureSelection);
  root.addEventListener("keyup", captureSelection);

  paintAnnotationMarks(root, args);
  if (args.selectedTargetId !== undefined) {
    send({ _tag: "ResolvedSelectedTarget", target: resolveSelectedTarget(root, args) });
  }

  return {
    update: (next) => {
      const prev = args;
      args = next;
      hovered = next.hovered;
      if (next.content !== prev.content || next.documentPath !== prev.documentPath) send({ _tag: "SwitchedDocument" });
      if (next.mode !== prev.mode) send({ _tag: "SwitchedMode" });
      if (next.resetToken !== prev.resetToken && next.resetToken !== undefined) send({ _tag: "ChangedResetToken" });
      if (
        next.annotations !== prev.annotations ||
        next.content !== prev.content ||
        next.documentPath !== prev.documentPath ||
        next.selectedAnnotationId !== prev.selectedAnnotationId
      ) {
        paintAnnotationMarks(root, next);
      }
      if (
        next.selectedTargetId !== undefined &&
        (next.selectedTargetId !== prev.selectedTargetId ||
          next.document !== prev.document ||
          next.canvasIndex !== prev.canvasIndex ||
          next.content !== prev.content ||
          next.contentHash !== prev.contentHash ||
          next.documentPath !== prev.documentPath)
      ) {
        send({ _tag: "ResolvedSelectedTarget", target: resolveSelectedTarget(root, next) });
      }
    },
    dispose: () => {
      root.removeEventListener("mousemove", onMouseMove);
      root.removeEventListener("mouseleave", onMouseLeave);
      root.removeEventListener("click", onClick);
      root.removeEventListener("mouseup", captureSelection);
      root.removeEventListener("keyup", captureSelection);
      unwrapAnnotationMarks(root);
    },
  };
}

export type DocTargetOverlayPart = "box" | "label";

export interface DocTargetOverlayPlacement {
  /** Follows a new target element. */
  readonly update: (target: HTMLElement) => void;
  readonly dispose: () => void;
}

/**
 * Places a hover or selected overlay (its box or its chip) over the target element, inside the
 * targeting container (the overlay's parent). It follows window resizes and scrolls of the
 * container's parent on the next frame. The hover box also marks its target
 * `docs-target-hovered` while it shows.
 */
export function placeDocTargetOverlay(
  node: HTMLElement,
  initial: HTMLElement,
  part: DocTargetOverlayPart,
  marksHover: boolean,
): DocTargetOverlayPlacement {
  const container = node.parentElement;
  const view = node.ownerDocument.defaultView;
  let target = initial;
  let frame = 0;

  const place = () => {
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const top = targetRect.top - containerRect.top + container.scrollTop;
    const left = targetRect.left - containerRect.left + container.scrollLeft;
    if (part === "box") {
      node.style.top = `${top - 3}px`;
      node.style.left = `${left - 3}px`;
      node.style.width = `${targetRect.width + 6}px`;
      node.style.height = `${targetRect.height + 6}px`;
    } else {
      node.style.top = `${Math.max(0, top - 24)}px`;
      node.style.left = `${left - 3}px`;
    }
  };
  const schedule = () => {
    if (!view) return;
    view.cancelAnimationFrame(frame);
    frame = view.requestAnimationFrame(place);
  };

  if (marksHover) target.classList.add("docs-target-hovered");
  place();
  const scrollParent = container?.parentElement;
  view?.addEventListener("resize", schedule, { passive: true });
  scrollParent?.addEventListener("scroll", schedule, { passive: true });

  return {
    update: (next) => {
      if (next !== target && marksHover) {
        target.classList.remove("docs-target-hovered");
        next.classList.add("docs-target-hovered");
      }
      target = next;
      place();
    },
    dispose: () => {
      view?.cancelAnimationFrame(frame);
      view?.removeEventListener("resize", schedule);
      scrollParent?.removeEventListener("scroll", schedule);
      if (marksHover) target.classList.remove("docs-target-hovered");
    },
  };
}

export type DocTargetPopupKind = "toolbar" | "annotation" | "canvas";

/**
 * Places the fixed toolbar or a popover by its target element, follows scrolls and resizes,
 * focuses the popover's field, and calls `dismiss` on a mousedown outside it (and on Escape
 * for the toolbar).
 */
export function placeDocTargetPopup(
  node: HTMLElement,
  anchor: HTMLElement,
  kind: DocTargetPopupKind,
  dismiss: () => void,
): () => void {
  const doc = node.ownerDocument;
  const view = doc.defaultView;
  if (!view) return () => undefined;

  const update = () => {
    const rect = anchor.getBoundingClientRect();
    if (kind === "toolbar") {
      node.style.top = `${Math.max(12, rect.top - 48)}px`;
      node.style.left = `${rect.left + rect.width / 2}px`;
      node.style.transform = "translateX(-50%)";
      return;
    }
    const width = Math.min(kind === "annotation" ? 384 : 360, view.innerWidth - 32);
    const flipAbove = view.innerHeight - rect.bottom < (kind === "annotation" ? 260 : 180);
    node.style.top = `${flipAbove ? rect.top - 8 : rect.bottom + 8}px`;
    node.style.left = `${Math.max(16, Math.min(rect.left + rect.width / 2 - width / 2, view.innerWidth - width - 16))}px`;
    node.style.width = `${width}px`;
    node.style.transform = flipAbove ? "translateY(-100%)" : "";
  };
  const onMouseDown = (event: MouseEvent) => {
    const rawTarget = event.target as Node | null;
    if (rawTarget && node.contains(rawTarget)) return;
    dismiss();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") dismiss();
  };

  update();
  view.addEventListener("scroll", update, true);
  view.addEventListener("resize", update);
  doc.addEventListener("mousedown", onMouseDown);
  if (kind === "toolbar") doc.addEventListener("keydown", onKeyDown);
  if (kind === "annotation") node.querySelector("textarea")?.focus();
  if (kind === "canvas") {
    const input = node.querySelector("input");
    input?.focus();
    input?.select();
  }

  return () => {
    view.removeEventListener("scroll", update, true);
    view.removeEventListener("resize", update);
    doc.removeEventListener("mousedown", onMouseDown);
    if (kind === "toolbar") doc.removeEventListener("keydown", onKeyDown);
  };
}
