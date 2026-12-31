import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { ANNOTATE_CURSOR_CSS } from "../../constants";
import { byIdentity, DocDocumentData, DocSelection, OverlayRect } from "../../types";
import { viewerOwnsEscape } from "../../dom";
import { TARGETING_CSS } from "./targeting-css";
import { trackAnnotateTargets, type TargetingReport } from "./targeting-dom";

/**
 * The annotate-mode surface: the shared targeting container around the
 * page's annotate flow (its `children` slot: staged review regions, waiting
 * threads, the inline composer and the read-only runs of the doc), with the
 * targeting rings drawn over it.
 *
 * The annotation UX standard (see prompt-kit's lab): a dotted glide ring and
 * a label chip follow the hovered block; clicking pins the target, which the
 * page opens the inline composer for; Cmd/Ctrl+drag selects a text range
 * inside a block. Canvas-object selection stays on the canvas embed's own
 * object select: the ring resolves canvas-object hovers but leaves their
 * clicks to the embed. The page owns the pinned target (`selection`).
 */

/** How far the ring extends past the target's box on every side. */
const RING_INSET = 3;
/** How far above the ring the label chip sits. */
const CHIP_LIFT = 24;

const StagedBlockIds = byIdentity((value: unknown): value is ReadonlySet<string> => value instanceof Set);

const TargetingArgs = {
  doc: DocDocumentData,
  path: Schema.String,
  stagedBlockIds: StagedBlockIds,
  selection: Schema.NullOr(DocSelection),
  resolveToken: Schema.String,
};

/**
 * Runs the targeting on the container: native listeners for hover, click and
 * Cmd/Ctrl+drag, and the ring geometry. It reports each ring change and each
 * pick; the args reach it without restarting.
 */
const TrackAnnotateTargets = Mount.makeStream(
  "TrackAnnotateTargets",
  { args: TargetingArgs },
  (node: HTMLDivElement, args, changes) =>
    Stream.callback<TargetingReport>(Effect.fnUntraced(function*(queue) {
      const tracker = yield* Effect.acquireRelease(
        Effect.sync(() => trackAnnotateTargets(node, args, (report) => Queue.offerUnsafe(queue, report))),
        (tracker) => Effect.sync(() => tracker.stop()),
      );
      yield* Stream.runForEach(changes, (next) => Effect.sync(() => tracker.update(next))).pipe(Effect.forkScoped);
    })),
);

export const AnnotateSurfaceProps = Schema.Struct({
  ...TargetingArgs,
  /** The container's classes: it must establish `position: relative`. */
  className: Schema.String,
});
export type AnnotateSurfaceProps = typeof AnnotateSurfaceProps.Type;

const HoverRing = Schema.Struct({ label: Schema.String, rect: OverlayRect });

const AnnotateSurfaceModel = Schema.Struct({
  hover: Schema.NullOr(HoverRing),
  selectedRect: Schema.NullOr(OverlayRect),
  dragRect: Schema.NullOr(OverlayRect),
});
type AnnotateSurfaceModel = typeof AnnotateSurfaceModel.Type;

export const AnnotateSurfaceMessage = UiSchema.TaggedEnum({
  HoveredTarget: { hover: Schema.NullOr(HoverRing) },
  MovedSelectedRing: { rect: Schema.NullOr(OverlayRect) },
  MovedDragRing: { rect: Schema.NullOr(OverlayRect) },
  PickedBlock: { blockId: Schema.String, label: Schema.String },
  PickedRange: { blockId: Schema.String, start: Schema.Number, end: Schema.Number, quote: Schema.String },
  PressedEscape: {},
});
type AnnotateSurfaceMessage = typeof AnnotateSurfaceMessage.Type;

export const AnnotateSurfaceEvents = UiSchema.TaggedEnum({
  /** Pin this target. */
  RequestedSelection: { selection: DocSelection },
  /** Escape inside the surface while a target is pinned. */
  RequestedClearSelection: {},
});
export type AnnotateSurfaceEvents = typeof AnnotateSurfaceEvents.Type;

const Msg = AnnotateSurfaceMessage;

const reportMessage = (report: TargetingReport): AnnotateSurfaceMessage => {
  switch (report._tag) {
    case "Hover":
      return Msg.HoveredTarget({ hover: report.hover });
    case "Selected":
      return Msg.MovedSelectedRing({ rect: report.rect });
    case "Drag":
      return Msg.MovedDragRing({ rect: report.rect });
    case "PickedBlock":
      return Msg.PickedBlock({ blockId: report.blockId, label: report.label });
    case "PickedRange":
      return Msg.PickedRange(report.range);
  }
};

const AnnotateSurfaceDef = Html.component({
  name: "AnnotateSurface",
  props: AnnotateSurfaceProps,
  model: AnnotateSurfaceModel,
  message: AnnotateSurfaceMessage,
  events: AnnotateSurfaceEvents,
  slots: ["children"],
});

const px = (value: number) => `${value}px`;

const RING_CLASS = "pointer-events-none absolute z-20 border-2 border-dotted border-primary";

/** The ring box around a target rect. */
const ringStyle = (rect: OverlayRect) => ({
  top: px(rect.top - RING_INSET),
  left: px(rect.left - RING_INSET),
  width: px(rect.width + RING_INSET * 2),
  height: px(rect.height + RING_INSET * 2),
  borderStyle: "dotted",
});

/** The hover ring, its label chip, the live drag ring and the selected ring, with their stylesheet. */
const TargetingOverlays = AnnotateSurfaceDef.fragment((h, model: AnnotateSurfaceModel) => {
  const suppressHover = h.props.selection !== null;
  const hover = !suppressHover && model.dragRect === null ? model.hover : null;
  // The chip floats above the ring; when that would clamp past the container top it sits inside the ring's corner.
  const ringTop = hover ? hover.rect.top - RING_INSET : 0;
  const ringLeft = hover ? hover.rect.left - RING_INSET : 0;
  const chipInside = hover ? ringTop - CHIP_LIFT < 0 : false;
  const chipTop = chipInside ? ringTop + 4 : hover ? hover.rect.top - CHIP_LIFT : 0;
  const chipLeft = chipInside ? ringLeft + 4 : Math.max(0, ringLeft);
  return [
    h.el("style").key("targeting-style").attr("data-annotation-ui", "style").children(TARGETING_CSS),
    hover
      ? h.div
        .key("hover-ring")
        .attrs({ "data-annotation-ui": "hover-ring", "data-annotation-ring": "" })
        .class(RING_CLASS)
        .style(ringStyle(hover.rect))
      : null,
    hover
      ? h.div
        .key("hover-chip")
        .attrs({
          "data-annotation-ui": "hover-chip",
          "data-annotation-chip": "",
          "data-annotation-chip-placement": chipInside ? "inside" : "above",
        })
        .class("pointer-events-none absolute z-30")
        .style({ top: px(chipTop), left: px(chipLeft) })
        .children(
          h.span
            .class("inline-block max-w-[280px] overflow-hidden text-ellipsis whitespace-nowrap rounded-sm border bg-popover px-1.5 py-0.5 text-xs text-popover-foreground shadow-sm")
            .children(hover.label),
        )
      : null,
    // The live drag ring tracks the in-progress Cmd/Ctrl selection; it stays off the glide transition.
    model.dragRect
      ? h.div
        .key("drag-ring")
        .attrs({ "data-annotation-ui": "drag-ring", "data-annotation-ring-selected": "" })
        .class(RING_CLASS)
        .style(ringStyle(model.dragRect))
      : null,
    model.selectedRect
      ? h.div
        .key("selected-ring")
        .attrs({ "data-annotation-ui": "selected-ring", "data-annotation-ring-selected": "" })
        .class(RING_CLASS)
        .style(ringStyle(model.selectedRect))
      : null,
  ];
});

export const AnnotateSurface = AnnotateSurfaceDef.make({
  init: () => ({ hover: null, selectedRect: null, dragRect: null }),
  update: {
    HoveredTarget: ($, { hover }) => $.evolve({ hover }),
    MovedSelectedRing: ($, { rect }) => $.evolve({ selectedRect: rect }),
    MovedDragRing: ($, { rect }) => $.evolve({ dragRect: rect }),
    PickedBlock: ($, { blockId, label }) =>
      $.emit(AnnotateSurfaceEvents.RequestedSelection({ selection: { kind: "block", blockId, label } })),
    PickedRange: ($, { blockId, start, end, quote }) =>
      $.emit(AnnotateSurfaceEvents.RequestedSelection({ selection: { kind: "text-range", blockId, start, end, quote } })),
    // Escape closes the inline composer and drops the pinned target.
    PressedEscape: ($) => ($.props.selection === null ? $.model : $.emit(AnnotateSurfaceEvents.RequestedClearSelection())),
  },
  view: (h, model) => {
    const { doc, path, stagedBlockIds, selection, resolveToken, className } = h.props;
    return h.div
      .attr("data-annotation-targeting", "true")
      .class(className)
      // The surface owns Escape while a target is pinned: cancelling it keeps the page's Escape from leaving AI mode too.
      .on("keydown", ({ key }) => (key === "Escape" && selection !== null && !viewerOwnsEscape() ? Msg.PressedEscape() : undefined), { preventDefault: true })
      .onMount(TrackAnnotateTargets({ doc, path, stagedBlockIds, selection, resolveToken }).pipe(Mount.map(reportMessage)))
      .children(
        h.slots.children,
        TargetingOverlays(h, model),
        h.el("style").key("cursor-style").children(ANNOTATE_CURSOR_CSS),
      );
  },
});
