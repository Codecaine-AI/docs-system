import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

/** Content placement inside the viewport: `translate(x, y) scale(zoom)`, origin 0 0. */
export type PanZoomView = { x: number; y: number; zoom: number };
type Point = { x: number; y: number };
type Size = { width: number; height: number };

const FIT_PADDING = 24;
const MAX_ZOOM = 8;
const BUTTON_STEP = 1.25;
const KEY_PAN = 48;
/** A wheel notch reports ~100px (or 3 lines); clamping keeps it near 1.35x while pinch deltas pass through. */
const MAX_WHEEL_DELTA = 30;
const LINE_HEIGHT = 16;
const ZOOM_EPSILON = 1e-6;

/** Keeps the content point under `point` (viewport px) fixed while changing zoom. */
export function zoomAtPoint(view: PanZoomView, point: Point, zoom: number): PanZoomView {
  const ratio = zoom / view.zoom;
  return { zoom, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio };
}

/** Largest zoom that shows all of `content` inside `viewport`, centered. Unmeasured sizes fall back to 1. */
export function fitContent(viewport: Size, content: Size): PanZoomView {
  const availableWidth = viewport.width - FIT_PADDING * 2;
  const availableHeight = viewport.height - FIT_PADDING * 2;
  const zoom = content.width > 0 && content.height > 0 && availableWidth > 0 && availableHeight > 0
    ? Math.min(availableWidth / content.width, availableHeight / content.height)
    : 1;
  return { zoom, x: (viewport.width - content.width * zoom) / 2, y: (viewport.height - content.height * zoom) / 2 };
}

/** Wheel deltaY normalized to pixels and clamped, then mapped to a multiplicative zoom factor. */
export function wheelZoomFactor(event: Pick<WheelEvent, "deltaY" | "deltaMode">, pageHeight: number): number {
  const unit = event.deltaMode === 1 ? LINE_HEIGHT : event.deltaMode === 2 ? pageHeight : 1;
  const delta = Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, event.deltaY * unit));
  return Math.exp(-delta * 0.01);
}

// ---------------------------------------------------------------------------
// The state: a pure model any host can keep
// ---------------------------------------------------------------------------

const SizeSchema = Schema.Struct({ width: Schema.Number, height: Schema.Number });

/** The view (`fit` is the zoom that frames the whole content; readout and clamps are relative to it), the last viewport size, and the gesture state. */
export const PanZoomState = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  zoom: Schema.Number,
  fit: Schema.Number,
  viewport: SizeSchema,
  /** The user moved the view: a resize no longer re-fits it. */
  moved: Schema.Boolean,
  panning: Schema.Boolean,
});
export type PanZoomState = typeof PanZoomState.Type;

export const initialPanZoom: PanZoomState = {
  x: 0, y: 0, zoom: 1, fit: 1, viewport: { width: 0, height: 0 }, moved: false, panning: false,
};

/** What the `TrackPanZoom` mount reports, and the controls a host wires (buttons, keys). */
export const PanZoomInput = UiSchema.TaggedEnum({
  /** The viewport's size. `refit: "always"` on enable; `"unlessMoved"` on a resize or a content size change. */
  Measured: { width: Schema.Number, height: Schema.Number, refit: Schema.Literals(["always", "unlessMoved"]) },
  /** One animation frame of wheel zoom toward a viewport point. */
  Wheeled: { factor: Schema.Number, x: Schema.Number, y: Schema.Number },
  StartedPan: {},
  /** One animation frame of drag, in px. */
  Dragged: { dx: Schema.Number, dy: Schema.Number },
  EndedPan: {},
  Disabled: {},
  PressedKey: { key: Schema.String, shift: Schema.Boolean },
  ClickedZoomIn: {},
  ClickedZoomOut: {},
  ClickedFit: {},
});
export type PanZoomInput = typeof PanZoomInput.Type;

const minZoom = (state: PanZoomState) => state.fit * 0.5;
const maxZoom = (state: PanZoomState) => Math.max(MAX_ZOOM, state.fit);

const fitState = (state: PanZoomState, viewport: Size, content: Size): PanZoomState => {
  const next = fitContent(viewport, content);
  return { ...state, ...next, fit: next.zoom, viewport, moved: false };
};

const zoomBy = (state: PanZoomState, factor: number, point?: Point): PanZoomState => {
  const anchor = point ?? { x: state.viewport.width / 2, y: state.viewport.height / 2 };
  const zoom = Math.min(maxZoom(state), Math.max(minZoom(state), state.zoom * factor));
  return { ...state, ...zoomAtPoint(state, anchor, zoom), moved: true };
};

const panBy = (state: PanZoomState, dx: number, dy: number): PanZoomState => ({
  ...state, x: state.x + dx, y: state.y + dy, moved: true,
});

/** The keys the viewport handles: arrows pan (Shift: 4x), + / = and - / _ zoom, 0 fits. */
export const isPanZoomKey = (key: string): boolean =>
  ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "_", "0"].includes(key);

/**
 * The next state after one input, for a content of `content` px. Map-style
 * navigation: wheel zooms toward the cursor, drag pans, arrows pan, + / - / 0
 * zoom and fit. It fits on enable and re-fits on a viewport or content
 * resize until the user moves the view.
 */
export const stepPanZoom = (state: PanZoomState, input: PanZoomInput, content: Size): PanZoomState => {
  switch (input._tag) {
    case "Measured": {
      const viewport = { width: input.width, height: input.height };
      return input.refit === "always" || !state.moved ? fitState(state, viewport, content) : { ...state, viewport };
    }
    case "Wheeled":
      return zoomBy(state, input.factor, { x: input.x, y: input.y });
    case "StartedPan":
      return { ...state, panning: true };
    case "Dragged":
      return panBy(state, input.dx, input.dy);
    case "EndedPan":
    case "Disabled":
      return { ...state, panning: false };
    case "PressedKey": {
      const step = input.shift ? KEY_PAN * 4 : KEY_PAN;
      switch (input.key) {
        case "ArrowLeft": return panBy(state, step, 0);
        case "ArrowRight": return panBy(state, -step, 0);
        case "ArrowUp": return panBy(state, 0, step);
        case "ArrowDown": return panBy(state, 0, -step);
        case "+": case "=": return zoomBy(state, BUTTON_STEP);
        case "-": case "_": return zoomBy(state, 1 / BUTTON_STEP);
        case "0": return fitState(state, state.viewport, content);
        default: return state;
      }
    }
    case "ClickedZoomIn":
      return zoomBy(state, BUTTON_STEP);
    case "ClickedZoomOut":
      return zoomBy(state, 1 / BUTTON_STEP);
    case "ClickedFit":
      return fitState(state, state.viewport, content);
  }
};

/** What a host draws from the state: the content transform, the readout and the button states. */
export const panZoomReadout = (state: PanZoomState) => ({
  transform: `translate(${state.x}px, ${state.y}px) scale(${state.zoom})`,
  /** Percent of the fitted zoom: Fit is always 100%. */
  zoomPercent: Math.round((state.zoom / state.fit) * 100),
  canZoomIn: state.zoom < maxZoom(state) - ZOOM_EPSILON,
  canZoomOut: state.zoom > minZoom(state) + ZOOM_EPSILON,
  isPanning: state.panning,
});

// ---------------------------------------------------------------------------
// The mount: native pointer, wheel and resize input on the viewport
// ---------------------------------------------------------------------------

/**
 * Tracks the viewport while `enabled`: its size (with ResizeObserver), the
 * wheel (native and non-passive, so preventDefault stops page scroll) and a
 * left-button drag with pointer capture. Wheel and drag are coalesced into
 * one report per animation frame, so a fast gesture costs one render a frame.
 * Issue it on the viewport after whatever makes it visible (e.g. a dialog's
 * show), so the first fit measures a laid-out box.
 */
export const TrackPanZoom = Mount.makeStream(
  "TrackPanZoom",
  { args: { enabled: Schema.Boolean, contentWidth: Schema.Number, contentHeight: Schema.Number } },
  (viewport: HTMLElement, _args, changes) =>
    Stream.callback<PanZoomInput>(Effect.fnUntraced(function*(queue) {
      const view = viewport.ownerDocument.defaultView!;
      let stop: (() => void) | null = null;
      let last: { enabled: boolean; contentWidth: number; contentHeight: number } | null = null;
      const measure = (refit: "always" | "unlessMoved") =>
        Queue.offerUnsafe(queue, PanZoomInput.Measured({ width: viewport.clientWidth, height: viewport.clientHeight, refit }));

      const start = () => {
        let factor = 1;
        let point: Point = { x: 0, y: 0 };
        let dx = 0;
        let dy = 0;
        let frame = 0;
        const commit = () => {
          frame = 0;
          if (factor !== 1) Queue.offerUnsafe(queue, PanZoomInput.Wheeled({ factor, ...point }));
          if (dx !== 0 || dy !== 0) Queue.offerUnsafe(queue, PanZoomInput.Dragged({ dx, dy }));
          factor = 1;
          dx = 0;
          dy = 0;
        };
        const schedule = () => { if (!frame) frame = view.requestAnimationFrame(commit); };
        const onWheel = (event: WheelEvent) => {
          event.preventDefault();
          const rect = viewport.getBoundingClientRect();
          factor *= wheelZoomFactor(event, viewport.clientHeight);
          point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
          schedule();
        };
        let pan: { pointerId: number; x: number; y: number } | null = null;
        const onPointerDown = (event: PointerEvent) => {
          if (event.button !== 0) return;
          // Capture throws for pointers the browser no longer considers active; the pan works without it.
          try { viewport.setPointerCapture?.(event.pointerId); } catch { /* best-effort */ }
          pan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
          Queue.offerUnsafe(queue, PanZoomInput.StartedPan());
        };
        const onPointerMove = (event: PointerEvent) => {
          if (!pan || pan.pointerId !== event.pointerId) return;
          dx += event.clientX - pan.x;
          dy += event.clientY - pan.y;
          pan.x = event.clientX;
          pan.y = event.clientY;
          schedule();
        };
        const onPointerEnd = (event: PointerEvent) => {
          if (pan?.pointerId !== event.pointerId) return;
          pan = null;
          if (frame) { view.cancelAnimationFrame(frame); commit(); }
          Queue.offerUnsafe(queue, PanZoomInput.EndedPan());
        };
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => measure("unlessMoved"));
        observer?.observe(viewport);
        viewport.addEventListener("wheel", onWheel, { passive: false });
        viewport.addEventListener("pointerdown", onPointerDown);
        viewport.addEventListener("pointermove", onPointerMove);
        viewport.addEventListener("pointerup", onPointerEnd);
        viewport.addEventListener("pointercancel", onPointerEnd);
        return () => {
          observer?.disconnect();
          if (frame) view.cancelAnimationFrame(frame);
          viewport.removeEventListener("wheel", onWheel);
          viewport.removeEventListener("pointerdown", onPointerDown);
          viewport.removeEventListener("pointermove", onPointerMove);
          viewport.removeEventListener("pointerup", onPointerEnd);
          viewport.removeEventListener("pointercancel", onPointerEnd);
        };
      };

      yield* Effect.addFinalizer(() => Effect.sync(() => stop?.()));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          const was = last;
          last = next;
          if (!next.enabled) {
            if (was?.enabled) {
              stop?.();
              stop = null;
              Queue.offerUnsafe(queue, PanZoomInput.Disabled());
            }
            return;
          }
          if (!was?.enabled) {
            // Opening always fits.
            measure("always");
            stop = start();
          } else if (was.contentWidth !== next.contentWidth || was.contentHeight !== next.contentHeight) {
            // A later content size change (text re-measured once fonts load) re-fits only a view the user has not moved.
            measure("unlessMoved");
          }
        })
      ).pipe(Effect.forkScoped);
    })),
);

// ---------------------------------------------------------------------------
// The headless component
// ---------------------------------------------------------------------------

export const PanZoomProps = Schema.Struct({
  contentWidth: Schema.Number,
  contentHeight: Schema.Number,
  /** Input attaches and the view fits while true (the dialog is open). */
  enabled: Schema.Boolean,
});
export type PanZoomProps = typeof PanZoomProps.Type;

/**
 * Map-style navigation for a fixed-size content layer, as a headless
 * component: it owns the view and the gesture, the host draws every element.
 *
 *   PanZoom(h, {
 *     props: { contentWidth, contentHeight, enabled: open },
 *     view: (panZoom) => [
 *       panZoom.zoomOut(h.button).children("−"),
 *       h.output(`${panZoom.zoomPercent}%`),
 *       panZoom.zoomIn(h.button).children("+"),
 *       panZoom.fit(h.button).children("Fit"),
 *       panZoom.viewport(h.div).class("docs-sequence-viewport").attr("aria-label", "...").children(
 *         panZoom.content(h.div).class("docs-sequence-expanded").children(diagram),
 *       ),
 *     ],
 *   })
 *
 * Parts: `viewport` (the TrackPanZoom mount, `tabindex=0`, `data-panning`,
 * the keys), `content` (width, height and transform style), `zoomIn` and
 * `zoomOut` (click, disabled at the clamps) and `fit` (click). Values:
 * `transform`, `zoomPercent`, `canZoomIn`, `canZoomOut`, `isPanning`.
 */
export const PanZoom = Html.component({
  name: "PanZoom",
  props: PanZoomProps,
  model: PanZoomState,
  message: PanZoomInput,
}).make({
  init: () => initialPanZoom,
  update: ($, input) => $.set(stepPanZoom($.model, input, { width: $.props.contentWidth, height: $.props.contentHeight })),
  parts: (p, model) => {
    const readout = panZoomReadout(model);
    return {
      ...readout,
      viewport: p.part("div", (b) =>
        b.onMount(TrackPanZoom({ enabled: p.props.enabled, contentWidth: p.props.contentWidth, contentHeight: p.props.contentHeight }))
          .attr("tabindex", "0")
          .attr("data-panning", readout.isPanning ? "true" : undefined)
          .on("keydown", ({ key, shift }) => (isPanZoomKey(key) ? PanZoomInput.PressedKey({ key, shift }) : undefined), { preventDefault: true })),
      content: p.part("div", (b) =>
        b.style({ width: `${p.props.contentWidth}px`, height: `${p.props.contentHeight}px`, transform: readout.transform })),
      zoomIn: p.part("button", (b) =>
        b.attr("type", "button").disabled(!readout.canZoomIn).on("click", PanZoomInput.ClickedZoomIn())),
      zoomOut: p.part("button", (b) =>
        b.attr("type", "button").disabled(!readout.canZoomOut).on("click", PanZoomInput.ClickedZoomOut())),
      fit: p.part("button", (b) => b.attr("type", "button").on("click", PanZoomInput.ClickedFit())),
    };
  },
});
