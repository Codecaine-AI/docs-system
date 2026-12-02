/**
 * Doc targeting layer — the Plannotator hover/pinpoint/selection UX extracted
 * from Spectre's app-level DocsViewer so every host gets it from the
 * framework (architecture rule: the docs framework owns the FULL docs UX;
 * hosts only wire clients/embeds).
 *
 * What it owns, verbatim from the Spectre implementation:
 *  - hover targeting: moving the pointer over a rendered block (anything
 *    matched by `TARGET_SELECTOR`) outlines it (`docs-target-hovered`) and
 *    shows a floating chip with the resolved target's type + label,
 *  - pinpoint mode: click resolves the block into a `ResolvedDocsTarget`
 *    (either reported to the host as `PickedTarget` when `reportsTargets` is
 *    set, or handled by the built-in annotation toolbar -> change-request /
 *    delete popover flow),
 *  - add mode: click opens the canvas-insert popover (`insertsCanvas`),
 *  - select mode: text selections become `text_range` targets,
 *  - the selected-target ring overlay (uncontrolled after a click, or
 *    controlled through `selectedTargetId` for hosts that keep their own
 *    selection state, e.g. the workbench's Plannotator pane),
 *  - annotation highlight marks over queued annotations (with the full
 *    dangling-anchor fallback chain — unresolvable anchors simply render no
 *    mark, they never crash),
 *  - the CSS for all of the above (`DOC_TARGETING_CSS`, injected by the
 *    layer itself).
 *
 * Bundle-mode awareness: pass `document` (the doc.json `DocDocument`) and the
 * layer resolves `[data-block-id]` wrappers against it — chip labels come
 * from the block registry's descriptors ("Paragraph", "Decision", ...) and
 * anchors carry the real block id. Canvas objects (`[data-canvas-object-id]`
 * inside an embedded canvas) get hover chips too; the optional `canvasIndex`
 * marks hovered objects that no longer exist in any known canvas as removed.
 * Canvas-object CLICKS are intentionally left to the canvas embed's own
 * object-select surface (DocBlockRenderer's `onCanvasObjectSelect`) so the
 * host receives a properly resolved `canvasSrc`.
 *
 * `DocTargetingLayer` wraps the host's content (its `children` slot) in the
 * targeting container. A host that composes its own container issues the
 * `TrackDocTargets` mount on it and `PlaceDocTargetOverlay` on its overlays.
 * The pointer, selection and mark work is native DOM code in the mounts
 * (doc-targeting-dom.ts); only state changes reach `update`.
 */
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Effect, Queue, Schema, Stream } from "effect";
import { CopyIcon, MessageSquareIcon, PanelsTopLeftIcon, Trash2Icon, XIcon } from "../effect-ui/icons";
import { Fragment } from "../effect-ui/view";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import type { DocsAnchor } from "./annotations";
import {
  clearDocumentSelection,
  defaultCanvasTitle,
  placeDocTargetOverlay,
  placeDocTargetPopup,
  targetKindLabel,
  trackDocTargets,
  type DocsAnnotationView,
  type DocTargetingCanvasIndex,
  type DocTargetSignal as DocTargetSignalValue,
} from "./doc-targeting-dom";
import { DocsInteractionMode, type ResolvedDocsTarget } from "./docs-targeting";

export type { DocsAnnotationView, DocTargetingCanvasIndex } from "./doc-targeting-dom";
export type { ResolvedDocsTarget } from "./docs-targeting";

/**
 * The targeting/annotation CSS previously inlined in Spectre's DocsViewer —
 * injected by the layer itself (a `<style>` inside the container), exported
 * for hosts that compose the container themselves.
 */
export const DOC_TARGETING_CSS = `
  .docs-markdown [data-docs-target],
  .docs-markdown [data-mdx-block],
  .docs-markdown [data-docs-block-type] {
    border-radius: var(--radius, 2px);
  }
  .docs-markdown.docs-mode-select [data-docs-target],
  .docs-markdown.docs-mode-select [data-mdx-block],
  .docs-markdown.docs-mode-select [data-docs-block-type] {
    cursor: text;
  }
  .docs-markdown.docs-mode-pinpoint [data-docs-target],
  .docs-markdown.docs-mode-pinpoint [data-mdx-block],
  .docs-markdown.docs-mode-pinpoint [data-docs-block-type] {
    cursor: crosshair;
  }
  .docs-markdown.docs-mode-add [data-docs-target],
  .docs-markdown.docs-mode-add [data-mdx-block],
  .docs-markdown.docs-mode-add [data-docs-block-type] {
    cursor: copy;
  }
  .docs-target-hovered {
    background: color-mix(in oklab, var(--primary) 3%, transparent);
  }
  .docs-target-selected {
    outline: var(--ds-border-width-focus) solid var(--primary);
    outline-offset: var(--ds-space-1);
    border-radius: var(--radius, 2px);
    background: color-mix(in oklab, var(--primary) 5%, transparent);
  }
  .docs-annotation-mark {
    border-radius: var(--radius, 2px);
    cursor: pointer;
    padding: 0.05em 0.12em;
  }
  .docs-annotation-change-request {
    background: color-mix(in oklab, var(--primary) 18%, transparent);
    box-shadow: inset 0 calc(-1 * var(--ds-border-width-focus)) 0 color-mix(in oklab, var(--primary) 55%, transparent);
  }
  .docs-annotation-delete {
    background: color-mix(in oklab, var(--destructive) 16%, transparent);
    color: var(--destructive);
    text-decoration-line: line-through;
    text-decoration-thickness: var(--ds-border-width-focus);
    text-decoration-color: color-mix(in oklab, var(--destructive) 70%, transparent);
  }
  .docs-annotation-mark:hover,
  .docs-annotation-focused {
    outline: var(--ds-border-width-focus) solid var(--primary);
    outline-offset: var(--ds-focus-ring-offset);
  }
`;

// ---------------------------------------------------------------------------
// Schemas. Host data, DOM nodes and targets compare by identity: they have no
// data encoding, and a mount reads them by reference.
// ---------------------------------------------------------------------------

const byIdentity = <A>(is: (value: unknown) => value is A) => {
  const declared = Schema.declare(is);
  return Schema.overrideToEquivalence<typeof declared>(() => (a, b) => a === b)(declared);
};

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const ElementData = byIdentity((value: unknown): value is HTMLElement =>
  typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);
const TargetData = byIdentity((value: unknown): value is ResolvedDocsTarget =>
  isObject(value) && "element" in value && "anchor" in value
);
const AnchorData = byIdentity((value: unknown): value is DocsAnchor => isObject(value));
const AnnotationData = byIdentity((value: unknown): value is DocsAnnotationView =>
  isObject(value) && typeof (value as DocsAnnotationView).id === "string"
);
const AnnotationList = byIdentity((value: unknown): value is ReadonlyArray<DocsAnnotationView> => Array.isArray(value));
const DocDocumentData = byIdentity((value: unknown): value is DocDocument =>
  isObject(value) && typeof (value as DocDocument).root === "string" && isObject((value as DocDocument).blocks)
);
const CanvasIndexData = byIdentity((value: unknown): value is DocTargetingCanvasIndex => isObject(value));
const ResetTokenData = byIdentity((_value: unknown): _value is unknown => true);

export const DocTargetingLayerProps = Schema.Struct({
  /** Interaction mode driving hover/click affordances. Defaults to "select". */
  mode: Schema.optional(DocsInteractionMode),
  /** Raw source content (markdown/MDX) for source-range anchor resolution. */
  content: Schema.optional(Schema.NullOr(Schema.String)),
  /** Content/doc hash stamped into anchors. Targeting is inert without it. */
  contentHash: Schema.optional(Schema.NullOr(Schema.String)),
  documentPath: Schema.String,
  /**
   * Bundle mode: the rendered doc.json document. Enables `[data-block-id]`
   * wrapper resolution (real block ids in anchors, block-registry labels
   * in chips) and `[data-canvas-object-id]` hover chips.
   */
  document: Schema.optional(Schema.NullOr(DocDocumentData)),
  /** Canvas object/connection id sets (dangling hints for canvas-object chips). */
  canvasIndex: Schema.optional(Schema.NullOr(CanvasIndexData)),
  /**
   * External selection (was `onTargetSelect`): resolved targets are emitted as
   * `PickedTarget` instead of opening the built-in annotation toolbar (the
   * host owns the composer, e.g. the workbench's Plannotator pane).
   */
  reportsTargets: Schema.optional(Schema.Boolean),
  /**
   * Controlled selected-ring id, matched against `[data-block-id]` /
   * `[data-canvas-object-id]` inside the container. Pass `null` to clear.
   * Omit (undefined) for internal, click-driven selection.
   */
  selectedTargetId: Schema.optional(Schema.NullOr(Schema.String)),
  annotations: Schema.optional(AnnotationList),
  selectedAnnotationId: Schema.optional(Schema.NullOr(Schema.String)),
  /** A click on a highlight mark emits `PickedAnnotation` (was `onSelectAnnotation`). */
  selectsAnnotations: Schema.optional(Schema.Boolean),
  /** Add mode opens the canvas-insert popover, which emits `RequestedInsertCanvas` (was `onInsertCanvas`). */
  insertsCanvas: Schema.optional(Schema.Boolean),
  isAnnotationLoading: Schema.optional(Schema.Boolean),
  isCanvasInserting: Schema.optional(Schema.Boolean),
  /** Change this value to clear transient targeting state (toolbar, popovers, selection, hover). */
  resetToken: Schema.optional(ResetTokenData),
  /** Classes for the targeting container (must establish `position: relative`). */
  className: Schema.optional(Schema.String),
});
export type DocTargetingLayerProps = typeof DocTargetingLayerProps.Type;

/** The layer's props without the container class. `A` is the host's annotation record. */
export type DocTargetingOptions<A extends DocsAnnotationView = DocsAnnotationView> =
  & Omit<DocTargetingLayerProps, "className" | "annotations">
  & { readonly annotations?: ReadonlyArray<A> | undefined };

const DocTargetingCreateAnnotationInput = Schema.Struct({
  intent: Schema.Literals(["delete", "change_request"]),
  body: Schema.String,
  anchor: AnchorData,
  resolution_target: Schema.Literal("agent"),
});
/** Payload of the built-in toolbar's create-annotation actions (`RequestedCreateAnnotation`). */
export type DocTargetingCreateAnnotationInput = typeof DocTargetingCreateAnnotationInput.Type;

/**
 * What the layer tells its host (each was a callback prop):
 * `ChangedSelection` = onSelectionChange, `PickedTarget` = onTargetSelect,
 * `PickedAnnotation` = onSelectAnnotation, `RequestedCreateAnnotation` =
 * onCreateAnnotation, `RequestedInsertCanvas` = onInsertCanvas.
 */
export const DocTargetingLayerEvents = UiSchema.TaggedEnum({
  ChangedSelection: { anchor: Schema.NullOr(AnchorData) },
  PickedTarget: { target: TargetData },
  PickedAnnotation: { annotation: AnnotationData },
  RequestedCreateAnnotation: { input: DocTargetingCreateAnnotationInput },
  RequestedInsertCanvas: { title: Schema.String, anchor: Schema.NullOr(AnchorData) },
});
export type DocTargetingLayerEvents = typeof DocTargetingLayerEvents.Type;

const DocTargetSignalCases = {
  HoveredTarget: { target: Schema.NullOr(TargetData) },
  PickedTarget: { target: TargetData },
  PickedCanvasTarget: { target: TargetData },
  ClearedTextSelection: {},
  ClickedAnnotation: { annotation: AnnotationData },
  ResolvedSelectedTarget: { target: Schema.NullOr(TargetData) },
  SwitchedDocument: {},
  SwitchedMode: {},
  ChangedResetToken: {},
};

/** What `TrackDocTargets` reports: each value is a change of the targeting state. */
export const DocTargetSignal = UiSchema.TaggedEnum(DocTargetSignalCases);
export type DocTargetSignal = typeof DocTargetSignal.Type;

export const DocTargetingLayerMessage = UiSchema.TaggedEnum({
  ...DocTargetSignalCases,
  ClickedCopy: {},
  SucceededWriteClipboard: {},
  CompletedWaitBeforeCopiedReset: {},
  ClickedMarkForDeletion: {},
  ClickedAddAnnotation: {},
  ClickedCloseToolbar: {},
  DismissedToolbar: {},
  UpdatedAnnotationBody: { value: Schema.String },
  PressedAnnotationKey: { key: Schema.String },
  ClickedCancelAnnotation: {},
  ClickedSubmitAnnotation: {},
  DismissedAnnotationPopover: {},
  UpdatedCanvasTitle: { value: Schema.String },
  PressedCanvasTitleKey: { key: Schema.String },
  ClickedCancelCanvasInsert: {},
  ClickedInsertCanvas: {},
  DismissedCanvasPopover: {},
});
export type DocTargetingLayerMessage = typeof DocTargetingLayerMessage.Type;

const PopoverState = Schema.Struct({ target: TargetData, text: Schema.String });

const DocTargetingLayerModel = Schema.Struct({
  hover: Schema.NullOr(TargetData),
  /** The click-driven selected target. */
  selected: Schema.NullOr(TargetData),
  /** The target `selectedTargetId` resolves to. */
  controlled: Schema.NullOr(TargetData),
  toolbar: Schema.NullOr(TargetData),
  copied: Schema.Boolean,
  annotationPopover: Schema.NullOr(PopoverState),
  canvasPopover: Schema.NullOr(PopoverState),
});

// ---------------------------------------------------------------------------
// Mounts and Commands
// ---------------------------------------------------------------------------

/**
 * The container's mount: hover, clicks and text selections, the annotation
 * highlight marks and the controlled selected ring. It reports each state
 * change as a `DocTargetSignal`.
 *
 *   h.div.onMount(TrackDocTargets({ ...args }).pipe(Mount.map(toMessage)))
 */
export const TrackDocTargets = Mount.makeStream(
  "TrackDocTargets",
  {
    args: {
      mode: DocsInteractionMode,
      content: Schema.optional(Schema.NullOr(Schema.String)),
      contentHash: Schema.optional(Schema.NullOr(Schema.String)),
      documentPath: Schema.String,
      document: Schema.optional(Schema.NullOr(DocDocumentData)),
      canvasIndex: Schema.optional(Schema.NullOr(CanvasIndexData)),
      blocked: Schema.Boolean,
      hovered: Schema.NullOr(ElementData),
      annotations: AnnotationList,
      selectedAnnotationId: Schema.optional(Schema.NullOr(Schema.String)),
      selectsAnnotations: Schema.Boolean,
      insertsCanvas: Schema.Boolean,
      selectedTargetId: Schema.optional(Schema.NullOr(Schema.String)),
      resetToken: Schema.optional(ResetTokenData),
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<DocTargetSignalValue>(Effect.fnUntraced(function*(queue) {
      const tracker = yield* Effect.acquireRelease(
        Effect.sync(() => trackDocTargets(node, args, (signal) => Queue.offerUnsafe(queue, signal))),
        (tracker) => Effect.sync(() => tracker.dispose()),
      );
      yield* Stream.runForEach(Stream.drop(changes, 1), (next) => Effect.sync(() => tracker.update(next))).pipe(
        Effect.forkScoped,
      );
    })),
);

/**
 * Places a hover or selected overlay part over its target, inside the container. The hover
 * box marks its target `docs-target-hovered` while it shows.
 */
export const PlaceDocTargetOverlay = Mount.makeStream(
  "PlaceDocTargetOverlay",
  { args: { target: ElementData, part: Schema.Literals(["box", "label"]), marksHover: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<never>(Effect.fnUntraced(function*() {
      const placement = yield* Effect.acquireRelease(
        Effect.sync(() => placeDocTargetOverlay(node, args.target, args.part, args.marksHover)),
        (placement) => Effect.sync(() => placement.dispose()),
      );
      yield* Stream.runForEach(changes, ({ target }) => Effect.sync(() => placement.update(target))).pipe(
        Effect.forkScoped,
      );
    })),
);

/** Places the toolbar or a popover by its target, focuses its field, and reports an outside press (or Escape on the toolbar). */
const PlaceDocTargetPopup = Mount.makeStream(
  "PlaceDocTargetPopup",
  { args: { anchor: ElementData, kind: Schema.Literals(["toolbar", "annotation", "canvas"]) } },
  (node: HTMLElement, args) =>
    Stream.callback<void>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => placeDocTargetPopup(node, args.anchor, args.kind, () => Queue.offerUnsafe(queue, undefined))),
        (dispose) => Effect.sync(dispose),
      )
    ),
);

/** Drops the document's text selection. */
export const ClearDocumentSelection = Command.make("ClearDocumentSelection", { args: {} }, () =>
  Effect.sync(() => {
    clearDocumentSelection();
    return Component.noop;
  }));

/** Writes the selected text to the clipboard. Where the Clipboard API is missing, or the write fails, it does nothing. */
export const WriteClipboard = Command.make("WriteClipboard", { args: { text: Schema.String } }, ({ text }) => {
  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (!clipboard || typeof clipboard.writeText !== "function") return Effect.succeed(Component.noop);
  return Effect.tryPromise(() => clipboard.writeText(text)).pipe(
    Effect.match({
      onSuccess: () => DocTargetingLayerMessage.SucceededWriteClipboard(),
      onFailure: () => Component.noop,
    }),
  );
});

/** Waits out the "Copied" label. */
export const WaitBeforeCopiedReset = Command.make("WaitBeforeCopiedReset", { args: {}, mode: "switch" }, () =>
  Effect.sleep(1200).pipe(Effect.as(DocTargetingLayerMessage.CompletedWaitBeforeCopiedReset())));

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

type H = Html.H<DocTargetingLayerMessage>;

const OVERLAY_TRANSITION = "all var(--ds-motion-duration-fast) var(--ds-motion-easing-decelerate)";

/** The hover or selected overlay: a box over the target and its chip. Both are children of the container. */
const DocsTargetOverlay = (
  h: H,
  target: ResolvedDocsTarget,
  variant: "hover" | "selected",
  doc: DocDocument | null | undefined,
) => {
  const isSelected = variant === "selected";
  return [
    h.div
      .key(`${variant}-box`)
      .attrs({ "data-docs-target-ui": "", "data-docs-target-overlay": variant })
      .class(cn(
        "pointer-events-none rounded-[var(--radius)] border-2",
        isSelected
          ? "border-primary bg-primary/10 ring-4 ring-primary/10"
          : "border-dashed border-primary/50 bg-primary/5",
      ))
      .style({ position: "absolute", zIndex: "var(--ds-z-raised)", transition: OVERLAY_TRANSITION })
      .onMount(PlaceDocTargetOverlay({ target: target.element, part: "box", marksHover: !isSelected })),
    h.div
      .key(`${variant}-label`)
      .attrs({ "data-docs-target-ui": "", "data-docs-target-overlay-label": variant })
      .class("pointer-events-none")
      .style({ position: "absolute", zIndex: "calc(var(--ds-z-raised) + 1)", transition: OVERLAY_TRANSITION })
      .onMount(PlaceDocTargetOverlay({ target: target.element, part: "label", marksHover: false }))
      .children(
        h.span
          .class(cn(
            "inline-block overflow-hidden text-ellipsis whitespace-nowrap rounded-[var(--radius)] px-1.5 font-mono text-[length:var(--ds-font-size-micro)] leading-[var(--ds-space-4)] text-primary-foreground",
            isSelected ? "bg-primary" : "max-w-65 bg-primary",
          ))
          .children(isSelected ? targetKindLabel(target, doc) : target.label),
      ),
  ];
};

const POPUP_CLASSES = "fixed z-[var(--ds-z-popover)] rounded-[var(--radius)] border bg-popover shadow-[var(--ds-shadow-glass)]";

const DocsAnnotationToolbar = (h: H, target: ResolvedDocsTarget, copied: boolean, isLoading: boolean) => {
  const copyLabel = copied ? "Copied" : "Copy selected text";
  return h.div
    .key("toolbar")
    .class(cn(POPUP_CLASSES, "p-1"))
    .onMount(
      PlaceDocTargetPopup({ anchor: target.element, kind: "toolbar" }).pipe(
        Mount.map(() => DocTargetingLayerMessage.DismissedToolbar()),
      ),
    )
    .children(
      h.div.class("flex items-center gap-0.5").children(
        Button(h, { variant: "ghost", size: "icon-sm" })
          .attrs({ type: "button", "aria-label": copyLabel, title: copyLabel })
          .on("click", DocTargetingLayerMessage.ClickedCopy())
          .children(CopyIcon(h, { class: "h-4 w-4" })),
        h.div.class("mx-0.5 h-5 w-px bg-border"),
        Button(h, { variant: "ghost", size: "icon-sm", class: "text-destructive hover:text-destructive" })
          .attrs({ type: "button", "aria-label": "Mark for deletion", title: "Mark for deletion" })
          .disabled(isLoading)
          .on("click", DocTargetingLayerMessage.ClickedMarkForDeletion())
          .children(Trash2Icon(h, { class: "h-4 w-4" })),
        Button(h, { variant: "ghost", size: "icon-sm" })
          .attrs({ type: "button", "aria-label": "Add annotation", title: "Add annotation" })
          .disabled(isLoading)
          .on("click", DocTargetingLayerMessage.ClickedAddAnnotation())
          .children(MessageSquareIcon(h, { class: "h-4 w-4" })),
        h.div.class("mx-0.5 h-5 w-px bg-border"),
        Button(h, { variant: "ghost", size: "icon-sm" })
          .attrs({ type: "button", "aria-label": "Close annotation toolbar", title: "Close" })
          .on("click", DocTargetingLayerMessage.ClickedCloseToolbar())
          .children(XIcon(h, { class: "h-4 w-4" })),
      ),
    );
};

const DocsAnnotationPopover = (h: H, state: typeof PopoverState.Type, isLoading: boolean) =>
  h.div
    .key("annotation-popover")
    .attr("role", "dialog")
    .class(cn(POPUP_CLASSES, "flex flex-col gap-2 p-3"))
    .onMount(
      PlaceDocTargetPopup({ anchor: state.target.element, kind: "annotation" }).pipe(
        Mount.map(() => DocTargetingLayerMessage.DismissedAnnotationPopover()),
      ),
    )
    .children(
      Textarea(h, { class: "min-h-24 resize-none text-[length:var(--ds-font-size-ui-lg)]" })
        .attrs({ rows: "4", placeholder: "Add an annotation..." })
        .value(state.text)
        .on("input", ({ value }) => DocTargetingLayerMessage.UpdatedAnnotationBody({ value }))
        .on(
          "keydown",
          ({ key, ctrl, meta }) =>
            key === "Escape" || ((ctrl || meta) && key === "Enter")
              ? DocTargetingLayerMessage.PressedAnnotationKey({ key })
              : undefined,
          { preventDefault: true },
        ),
      h.div.class("flex justify-end gap-2").children(
        Button(h, { variant: "ghost", size: "sm" })
          .attr("type", "button")
          .on("click", DocTargetingLayerMessage.ClickedCancelAnnotation())
          .children("Cancel"),
        Button(h, { size: "sm" })
          .attr("type", "button")
          .disabled(!state.text.trim() || isLoading)
          .on("click", DocTargetingLayerMessage.ClickedSubmitAnnotation())
          .children(isLoading ? "Queuing" : "Submit"),
      ),
    );

const DocsCanvasInsertPopover = (h: H, state: typeof PopoverState.Type, isLoading: boolean) =>
  h.div
    .key("canvas-popover")
    .attr("role", "dialog")
    .class(cn(POPUP_CLASSES, "flex flex-col gap-3 p-3"))
    .onMount(
      PlaceDocTargetPopup({ anchor: state.target.element, kind: "canvas" }).pipe(
        Mount.map(() => DocTargetingLayerMessage.DismissedCanvasPopover()),
      ),
    )
    .children(
      h.label.class("grid gap-1 text-[length:var(--ds-font-size-ui-xs)]").children(
        h.span.class("text-muted-foreground").children("Diagram title"),
        Input(h)
          .value(state.text)
          .disabled(isLoading)
          .on("input", ({ value }) => DocTargetingLayerMessage.UpdatedCanvasTitle({ value }))
          .on(
            "keydown",
            ({ key }) =>
              key === "Escape" || key === "Enter" ? DocTargetingLayerMessage.PressedCanvasTitleKey({ key }) : undefined,
            { preventDefault: true },
          ),
      ),
      h.div.class("flex justify-end gap-2").children(
        Button(h, { variant: "ghost", size: "sm" })
          .attr("type", "button")
          .on("click", DocTargetingLayerMessage.ClickedCancelCanvasInsert())
          .children("Cancel"),
        Button(h, { size: "sm" })
          .attr("type", "button")
          .disabled(!state.text.trim() || isLoading)
          .on("click", DocTargetingLayerMessage.ClickedInsertCanvas())
          .children(PanelsTopLeftIcon(h, { class: "h-3.5 w-3.5" }), isLoading ? "Inserting" : "Insert diagram"),
      ),
    );

/** The container's mode classes (cursor + `.docs-mode-*` hooks). */
const containerClassName = (mode: DocsInteractionMode) =>
  cn(
    mode === "pinpoint" || mode === "add" ? "docs-mode-pinpoint cursor-crosshair" : "docs-mode-select cursor-text",
    mode === "add" && "docs-mode-add cursor-copy",
  );

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const DocTargetingLayerDef = Html.component({
  name: "DocTargetingLayer",
  props: DocTargetingLayerProps,
  model: DocTargetingLayerModel,
  message: DocTargetingLayerMessage,
  events: DocTargetingLayerEvents,
  slots: ["children"],
  // Hover, targets and popovers point at DOM nodes: nothing to restore.
  restore: false,
});

const dropped = {
  toolbar: null,
  annotationPopover: null,
  canvasPopover: null,
  hover: null,
  selected: null,
} as const;

const createAnnotation = (input: DocTargetingCreateAnnotationInput) =>
  DocTargetingLayerEvents.RequestedCreateAnnotation({ input });

const closeAnnotation = DocTargetingLayerDef.update("ClickedCancelAnnotation", ($) =>
  $.evolve({ annotationPopover: null, selected: null }).run(ClearDocumentSelection.make()));

const submitAnnotation = DocTargetingLayerDef.update("ClickedSubmitAnnotation", ($) => {
  const popover = $.model.annotationPopover;
  const body = popover?.text.trim() ?? "";
  if (popover === null || !body) return $.model;
  return $.evolve({ annotationPopover: null, selected: null })
    .emit(createAnnotation({
      intent: "change_request",
      body,
      anchor: popover.target.anchor,
      resolution_target: "agent",
    }))
    .run(ClearDocumentSelection.make());
});

const closeCanvas = DocTargetingLayerDef.update("ClickedCancelCanvasInsert", ($) =>
  $.evolve({ canvasPopover: null, selected: null }).run(ClearDocumentSelection.make()));

const submitCanvas = DocTargetingLayerDef.update("ClickedInsertCanvas", ($) => {
  const popover = $.model.canvasPopover;
  const title = popover?.text.trim() ?? "";
  if (popover === null || !title) return $.model;
  return $.evolve({ canvasPopover: null, selected: null })
    .emit(DocTargetingLayerEvents.RequestedInsertCanvas({ title, anchor: popover.target.anchor }))
    .run(ClearDocumentSelection.make());
});

/**
 * The default composition: a container (class `className` plus the mode
 * classes) around the host's `children` slot, with the targeting styles and
 * the hover/selected overlays, followed by the built-in annotation toolbar and
 * popovers while one is open.
 *
 *   DocTargetingLayer(h, {
 *     props: { mode, content, contentHash, documentPath, className },
 *     slots: { children: [content] },
 *     onEmit: { RequestedCreateAnnotation: ({ input }) => Message.RequestedAnnotation({ input }) },
 *   })
 */
export const DocTargetingLayer = DocTargetingLayerDef.make({
  init: () => ({
    hover: null,
    selected: null,
    controlled: null,
    toolbar: null,
    copied: false,
    annotationPopover: null,
    canvasPopover: null,
  }),
  update: {
    HoveredTarget: ($, { target }) => $.evolve({ hover: target }),
    PickedTarget: ($, { target }) => {
      const changed = DocTargetingLayerEvents.ChangedSelection({ anchor: target.anchor });
      if ($.props.reportsTargets === true) {
        const controlled = $.props.selectedTargetId !== undefined;
        return $.evolve({
          hover: null,
          selected: controlled ? $.model.selected : target,
          toolbar: null,
          annotationPopover: null,
          canvasPopover: null,
        })
          .emit(changed)
          .emit(DocTargetingLayerEvents.PickedTarget({ target }));
      }
      return $.evolve({
        hover: null,
        selected: target,
        annotationPopover: null,
        canvasPopover: null,
        toolbar: target,
        copied: false,
      }).emit(changed);
    },
    PickedCanvasTarget: ($, { target }) =>
      $.evolve({
        hover: null,
        selected: target,
        toolbar: null,
        annotationPopover: null,
        canvasPopover: { target, text: defaultCanvasTitle(target.anchor) },
      }).emit(DocTargetingLayerEvents.ChangedSelection({ anchor: target.anchor })),
    ClearedTextSelection: ($) =>
      $.evolve({ toolbar: null }).emit(DocTargetingLayerEvents.ChangedSelection({ anchor: null })),
    ClickedAnnotation: ($, { annotation }) =>
      $.evolve(dropped)
        .emit(DocTargetingLayerEvents.ChangedSelection({ anchor: annotation.anchor }))
        .emit(DocTargetingLayerEvents.PickedAnnotation({ annotation })),
    ResolvedSelectedTarget: ($, { target }) => $.evolve({ controlled: target }),
    SwitchedDocument: ($) => $.evolve(dropped),
    SwitchedMode: ($) => $.evolve({ hover: null }),
    ChangedResetToken: ($) => $.evolve(dropped),
    ClickedCopy: ($) =>
      $.model.toolbar === null ? $.model : $.run(WriteClipboard.make({ text: $.model.toolbar.anchor.text_quote })),
    SucceededWriteClipboard: ($) => $.evolve({ copied: true }).run(WaitBeforeCopiedReset.make()),
    CompletedWaitBeforeCopiedReset: ($) => $.evolve({ copied: false }),
    ClickedMarkForDeletion: ($) =>
      $.model.toolbar === null
        ? $.model
        : $.evolve({ toolbar: null, annotationPopover: null, selected: null })
          .emit(createAnnotation({
            intent: "delete",
            body: "Delete this selection.",
            anchor: $.model.toolbar.anchor,
            resolution_target: "agent",
          }))
          .run(ClearDocumentSelection.make()),
    ClickedAddAnnotation: ($) =>
      $.model.toolbar === null
        ? $.model
        : $.evolve({ annotationPopover: { target: $.model.toolbar, text: "" }, canvasPopover: null, toolbar: null }),
    ClickedCloseToolbar: ($) => $.evolve({ toolbar: null, selected: null }).run(ClearDocumentSelection.make()),
    DismissedToolbar: ($) => $.evolve({ toolbar: null, selected: null }).run(ClearDocumentSelection.make()),
    UpdatedAnnotationBody: ($, { value }) =>
      $.evolve({ annotationPopover: (popover) => (popover === null ? null : { ...popover, text: value }) }),
    PressedAnnotationKey: ($, { key }) =>
      key === "Escape"
        ? closeAnnotation($, DocTargetingLayerMessage.ClickedCancelAnnotation())
        : submitAnnotation($, DocTargetingLayerMessage.ClickedSubmitAnnotation()),
    ClickedCancelAnnotation: closeAnnotation,
    ClickedSubmitAnnotation: submitAnnotation,
    DismissedAnnotationPopover: ($) => closeAnnotation($, DocTargetingLayerMessage.ClickedCancelAnnotation()),
    UpdatedCanvasTitle: ($, { value }) =>
      $.evolve({ canvasPopover: (popover) => (popover === null ? null : { ...popover, text: value }) }),
    PressedCanvasTitleKey: ($, { key }) =>
      key === "Escape"
        ? closeCanvas($, DocTargetingLayerMessage.ClickedCancelCanvasInsert())
        : submitCanvas($, DocTargetingLayerMessage.ClickedInsertCanvas()),
    ClickedCancelCanvasInsert: closeCanvas,
    ClickedInsertCanvas: submitCanvas,
    DismissedCanvasPopover: ($) => closeCanvas($, DocTargetingLayerMessage.ClickedCancelCanvasInsert()),
  },
  view: (h, model) => {
    const props = h.props;
    const mode = props.mode ?? "select";
    const overlaysActive = mode === "pinpoint" || mode === "add";
    const selected = props.selectedTargetId !== undefined ? model.controlled : model.selected;
    const hoverShown = overlaysActive && model.hover !== null && model.hover.element !== selected?.element
      ? model.hover
      : null;
    const selectedShown = overlaysActive ? selected : null;
    const container = h.div
      .class(cn(props.className, containerClassName(mode)))
      .onMount(
        TrackDocTargets({
          mode,
          content: props.content,
          contentHash: props.contentHash,
          documentPath: props.documentPath,
          document: props.document,
          canvasIndex: props.canvasIndex,
          blocked: model.toolbar !== null || model.annotationPopover !== null || model.canvasPopover !== null,
          hovered: model.hover?.element ?? null,
          annotations: props.annotations ?? NO_ANNOTATIONS,
          selectedAnnotationId: props.selectedAnnotationId,
          selectsAnnotations: props.selectsAnnotations === true,
          insertsCanvas: props.insertsCanvas === true,
          selectedTargetId: props.selectedTargetId,
          resetToken: props.resetToken,
        }).pipe(Mount.map((signal): DocTargetingLayerMessage => signal)),
      )
      .children(
        h.el("style").children(DOC_TARGETING_CSS),
        h.slots.children,
        hoverShown === null ? null : DocsTargetOverlay(h, hoverShown, "hover", props.document),
        selectedShown === null ? null : DocsTargetOverlay(h, selectedShown, "selected", props.document),
      );
    return Fragment(h, {
      slots: {
        children: [
          container,
          model.toolbar === null
            ? null
            : DocsAnnotationToolbar(h, model.toolbar, model.copied, props.isAnnotationLoading === true),
          model.annotationPopover === null
            ? null
            : DocsAnnotationPopover(h, model.annotationPopover, props.isAnnotationLoading === true),
          model.canvasPopover === null
            ? null
            : DocsCanvasInsertPopover(h, model.canvasPopover, props.isCanvasInserting === true),
        ],
      },
    });
  },
});

const NO_ANNOTATIONS: ReadonlyArray<DocsAnnotationView> = [];

export default DocTargetingLayer;
