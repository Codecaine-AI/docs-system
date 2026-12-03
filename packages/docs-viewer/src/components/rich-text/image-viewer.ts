import { Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html, HtmlSubscription } from "@effect/ui/html";
import { Effect, Exit, Queue, Schema, Scope, Stream } from "effect";
import { fitContent, wheelZoomFactor, zoomAtPoint } from "../../transitions/usePanZoom";
import { Maximize2Icon, XIcon } from "../../effect-ui/icons";
import { Fragment } from "../../effect-ui/view";
import { makeViewerMotion } from "./viewer-motion";

/**
 * An inline image that opens the full-screen pan/zoom viewer — the image
 * counterpart of the sequence and canvas "View larger" previews.
 *
 * Static publishing renders the trigger as markup, so the button carries
 * `data-docs-image-expand` plus its src/alt/title; the published page opens
 * the viewer from those attributes with `openImageViewer`.
 */
export const ImageExpandTrigger = <M>(
  h: Html.H<M>,
  options: {
    readonly src: string;
    readonly alt: string;
    /** The viewer's title, which also names the trigger. */
    readonly label: string;
    readonly class?: string | undefined;
    readonly loading?: string | undefined;
    readonly decoding?: string | undefined;
    /** Overlay the corner expand glyph. Off when the host draws its own control. */
    readonly hint: boolean;
    readonly onOpen: M;
  },
) =>
  h.button
    .attrs({
      type: "button",
      class: "docs-image-expand-trigger",
      "data-docs-image-expand": "",
      "data-src": options.src,
      "data-alt": options.alt,
      "data-title": options.label,
      "aria-label": `Open ${options.label} in full-screen viewer`,
    })
    .on("click", options.onOpen)
    .children(
      h.img.attrs({
        src: options.src,
        alt: options.alt,
        class: options.class,
        loading: options.loading,
        decoding: options.decoding,
      }),
      options.hint
        ? h.span.attrs({ class: "docs-image-expand-hint", "aria-hidden": "true" }).children(Maximize2Icon(h, { size: 14 }))
        : null,
    );

// ---------------------------------------------------------------------------
// The viewer
// ---------------------------------------------------------------------------

const MAX_ZOOM = 8;
const BUTTON_STEP = 1.25;
const KEY_PAN = 48;
const ZOOM_EPSILON = 1e-6;

const Size = Schema.Struct({ width: Schema.Number, height: Schema.Number });
type Size = typeof Size.Type;
/** Content placement inside the viewport: `translate(x, y) scale(zoom)`. `fit` is the zoom that frames the whole content. */
const PanZoomView = Schema.Struct({ x: Schema.Number, y: Schema.Number, zoom: Schema.Number, fit: Schema.Number });
type PanZoomView = typeof PanZoomView.Type;

const minZoom = (view: PanZoomView) => view.fit * 0.5;
const maxZoom = (view: PanZoomView) => Math.max(MAX_ZOOM, view.fit);

const fitView = (viewport: Size, content: Size): PanZoomView => {
  const next = fitContent(viewport, content);
  return { ...next, fit: next.zoom };
};

const zoomView = (view: PanZoomView, factor: number, point: { x: number; y: number }): PanZoomView => {
  const zoom = Math.min(maxZoom(view), Math.max(minZoom(view), view.zoom * factor));
  return { ...view, ...zoomAtPoint(view, point, zoom) };
};

/** An element, as a prop: it has no data encoding, so it compares by identity. */
const ElementProp = Schema.declare((value: unknown): value is HTMLElement =>
  typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);

/** Whose focus the viewer returns on close: the preview it grew from, or the panel head's Expand button. */
const ReturnFocus = Schema.Literals(["source", "header"]);

const ImageViewerOverlayProps = Schema.Struct({
  src: Schema.String,
  alt: Schema.String,
  title: Schema.String,
  returnFocus: ReturnFocus,
});
const ImageViewerDialogProps = Schema.Struct({
  ...ImageViewerOverlayProps.fields,
  /** The preview the viewer grows from and shrinks back to. */
  expansionSource: Schema.optional(ElementProp),
});
type ImageViewerDialogProps = typeof ImageViewerDialogProps.Type;

const ImageViewerDialogModel = Schema.Struct({
  image: Size,
  viewport: Size,
  view: PanZoomView,
  /** The reader moved the view: a resize no longer re-fits it. */
  moved: Schema.Boolean,
  panning: Schema.Boolean,
  closing: Schema.Boolean,
});
type ImageViewerDialogModel = typeof ImageViewerDialogModel.Type;

export const ImageViewerDialogMessage = UiSchema.TaggedEnum({
  MeasuredImage: { width: Schema.Number, height: Schema.Number },
  MeasuredViewport: { width: Schema.Number, height: Schema.Number },
  WheeledViewport: { factor: Schema.Number, x: Schema.Number, y: Schema.Number },
  DraggedViewport: { dx: Schema.Number, dy: Schema.Number },
  StartedPan: {},
  EndedPan: {},
  PressedViewportKey: { key: Schema.String, shift: Schema.Boolean },
  ClickedZoomIn: {},
  ClickedZoomOut: {},
  ClickedFit: {},
  RequestedClose: {},
  FinishedClose: {},
  ClosedDialog: {},
});
type ImageViewerDialogMessage = typeof ImageViewerDialogMessage.Type;

const ImageViewerDialogEvents = UiSchema.TaggedEnum({ Closed: {} });

const Msg = ImageViewerDialogMessage;

/**
 * Shows the dialog non-modal while it is mounted: it grows out of the
 * preview, locks the page scroll, and reports the preview image's natural
 * size. `closing` shrinks it back onto the preview and then reports
 * `FinishedClose`. On unmount it closes, unlocks the scroll and returns focus.
 */
const RunImageViewer = Mount.makeStream(
  "RunImageViewer",
  { args: { closing: Schema.Boolean, returnFocus: ReturnFocus, expansionSource: Schema.optional(ElementProp) } },
  (dialog: HTMLDialogElement, args, changes) =>
    Stream.callback<ImageViewerDialogMessage>(Effect.fnUntraced(function*(queue) {
      const source = args.expansionSource;
      const returnTo = args.returnFocus === "header"
        ? source?.closest("figure")?.querySelector<HTMLElement>("[data-media-head] [data-docs-image-expand]") ?? source
        : source;
      const motion = makeViewerMotion();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previousOverflow = document.body.style.overflow;
          dialog.show();
          motion.captureOrigin(source ?? null);
          motion.animateOpen(dialog);
          document.body.style.overflow = "hidden";
          const preview = source?.querySelector("img");
          if (preview) Queue.offerUnsafe(queue, Msg.MeasuredImage({ width: preview.naturalWidth, height: preview.naturalHeight }));
          return previousOverflow;
        }),
        (previousOverflow) =>
          Effect.sync(() => {
            motion.cancel();
            dialog.close();
            document.body.style.overflow = previousOverflow;
            returnTo?.focus();
          }),
      );
      yield* Stream.runForEach(changes, ({ closing }) =>
        Effect.sync(() => {
          if (!closing) return;
          // The full-size image lands on the inline image, and the header and page fade around it.
          motion.animateClose(dialog, source ?? null, () => Queue.offerUnsafe(queue, Msg.FinishedClose()), {
            content: dialog.querySelector<HTMLElement>(".docs-image-expanded"),
            target: source?.querySelector("img") ?? source,
          });
        })).pipe(Effect.forkScoped);
    })),
);

/**
 * Map-style navigation of the viewport: its size (the view fits it until the
 * reader moves it), the wheel zooming toward the cursor, coalesced into one
 * message per animation frame, and a left-button drag that pans.
 */
const TrackPanZoom = Mount.makeStream(
  "TrackPanZoom",
  {},
  (viewport: HTMLElement) =>
    Stream.callback<ImageViewerDialogMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const measure = () =>
            Queue.offerUnsafe(queue, Msg.MeasuredViewport({ width: viewport.clientWidth, height: viewport.clientHeight }));
          measure();
          const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
          observer?.observe(viewport);

          let factor = 1;
          let point = { x: 0, y: 0 };
          let frame = 0;
          const commit = () => {
            frame = 0;
            const pending = factor;
            factor = 1;
            Queue.offerUnsafe(queue, Msg.WheeledViewport({ factor: pending, ...point }));
          };
          // Native and non-passive, so preventDefault stops the page scroll.
          const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            const rect = viewport.getBoundingClientRect();
            factor *= wheelZoomFactor(event, viewport.clientHeight);
            point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
            if (!frame) frame = requestAnimationFrame(commit);
          };

          let pan: { pointerId: number; x: number; y: number } | null = null;
          const onPointerDown = (event: PointerEvent) => {
            if (event.button !== 0) return;
            // Capture throws for pointers the browser no longer considers active; the pan works without it.
            try {
              viewport.setPointerCapture?.(event.pointerId);
            } catch {
              // best-effort
            }
            pan = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
            Queue.offerUnsafe(queue, Msg.StartedPan());
          };
          const onPointerMove = (event: PointerEvent) => {
            if (!pan || pan.pointerId !== event.pointerId) return;
            Queue.offerUnsafe(queue, Msg.DraggedViewport({ dx: event.clientX - pan.x, dy: event.clientY - pan.y }));
            pan.x = event.clientX;
            pan.y = event.clientY;
          };
          const onPointerEnd = (event: PointerEvent) => {
            if (pan?.pointerId !== event.pointerId) return;
            pan = null;
            Queue.offerUnsafe(queue, Msg.EndedPan());
          };
          viewport.addEventListener("wheel", onWheel, { passive: false });
          viewport.addEventListener("pointerdown", onPointerDown);
          viewport.addEventListener("pointermove", onPointerMove);
          viewport.addEventListener("pointerup", onPointerEnd);
          viewport.addEventListener("pointercancel", onPointerEnd);
          return () => {
            observer?.disconnect();
            if (frame) cancelAnimationFrame(frame);
            viewport.removeEventListener("wheel", onWheel);
            viewport.removeEventListener("pointerdown", onPointerDown);
            viewport.removeEventListener("pointermove", onPointerMove);
            viewport.removeEventListener("pointerup", onPointerEnd);
            viewport.removeEventListener("pointercancel", onPointerEnd);
          };
        }),
        (stop) => Effect.sync(stop),
      )
    ),
);

/** Reports the expanded image's natural size, now when it has loaded and on each load. */
const MeasureNaturalSize = Mount.makeStream(
  "MeasureNaturalSize",
  {},
  (image: HTMLImageElement) =>
    Stream.callback<ImageViewerDialogMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const report = () => Queue.offerUnsafe(queue, Msg.MeasuredImage({ width: image.naturalWidth, height: image.naturalHeight }));
          if (image.complete && image.naturalWidth > 0) report();
          image.addEventListener("load", report);
          return report;
        }),
        (report) => Effect.sync(() => image.removeEventListener("load", report)),
      )
    ),
);

const VIEWPORT_LABEL = "Image. Drag or use arrow keys to pan; scroll or press plus and minus to zoom; 0 fits.";

const viewportKey = (payload: { readonly key: string; readonly shift: boolean }) =>
  ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "_", "0"].includes(payload.key)
    ? Msg.PressedViewportKey({ key: payload.key, shift: payload.shift })
    : undefined;

const center = (model: ImageViewerDialogModel) => ({ x: model.viewport.width / 2, y: model.viewport.height / 2 });

const refit = (model: ImageViewerDialogModel, patch: Partial<ImageViewerDialogModel>): ImageViewerDialogModel => {
  const next = { ...model, ...patch };
  return next.moved ? next : { ...next, view: fitView(next.viewport, next.image) };
};

const panBy = (model: ImageViewerDialogModel, dx: number, dy: number): ImageViewerDialogModel => ({
  ...model,
  moved: true,
  view: { ...model.view, x: model.view.x + dx, y: model.view.y + dy },
});

const zoomBy = (model: ImageViewerDialogModel, factor: number): ImageViewerDialogModel => ({
  ...model,
  moved: true,
  view: zoomView(model.view, factor, center(model)),
});

const fit = (model: ImageViewerDialogModel): ImageViewerDialogModel => ({ ...model, moved: false, view: fitView(model.viewport, model.image) });

const pressedKey = (model: ImageViewerDialogModel, key: string, shift: boolean): ImageViewerDialogModel => {
  const step = shift ? KEY_PAN * 4 : KEY_PAN;
  switch (key) {
    case "ArrowLeft": return panBy(model, step, 0);
    case "ArrowRight": return panBy(model, -step, 0);
    case "ArrowUp": return panBy(model, 0, step);
    case "ArrowDown": return panBy(model, 0, -step);
    case "+": case "=": return zoomBy(model, BUTTON_STEP);
    case "-": case "_": return zoomBy(model, 1 / BUTTON_STEP);
    default: return fit(model);
  }
};

const VIEWER_BUTTON = "rounded border px-3 py-1";

/** Full-screen viewer: fits on open, wheel zooms toward the cursor, drag pans. It closes on Escape from anywhere on the page, since it is not modal. */
export const ImageViewerDialog = Html.component({
  name: "ImageViewerDialog",
  props: ImageViewerDialogProps,
  model: ImageViewerDialogModel,
  message: ImageViewerDialogMessage,
  events: ImageViewerDialogEvents,
}).make({
  init: () => ({
    image: { width: 0, height: 0 },
    viewport: { width: 0, height: 0 },
    view: { x: 0, y: 0, zoom: 1, fit: 1 },
    moved: false,
    panning: false,
    closing: false,
  }),
  update: {
    MeasuredImage: ($, size) => $.set(refit($.model, { image: size })),
    MeasuredViewport: ($, size) => $.set(refit($.model, { viewport: size })),
    WheeledViewport: ($, { factor, x, y }) =>
      $.evolve({ moved: true, view: (view) => zoomView(view, factor, { x, y }) }),
    DraggedViewport: ($, { dx, dy }) => $.set(panBy($.model, dx, dy)),
    StartedPan: ($) => $.evolve({ panning: true }),
    EndedPan: ($) => $.evolve({ panning: false }),
    PressedViewportKey: ($, { key, shift }) => $.set(pressedKey($.model, key, shift)),
    ClickedZoomIn: ($) => $.set(zoomBy($.model, BUTTON_STEP)),
    ClickedZoomOut: ($) => $.set(zoomBy($.model, 1 / BUTTON_STEP)),
    ClickedFit: ($) => $.set(fit($.model)),
    RequestedClose: ($) => $.evolve({ closing: true }),
    FinishedClose: ($) => $.emit(ImageViewerDialogEvents.Closed()),
    ClosedDialog: ($) => $.emit(ImageViewerDialogEvents.Closed()),
  },
  subscriptions: () => [
    HtmlSubscription.onDocument(
      "keydown",
      (payload) => (payload.key === "Escape" ? Msg.RequestedClose() : undefined),
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const { src, alt, title, returnFocus, expansionSource } = h.props;
    const { view, image } = model;
    const zoomPercent = Math.round((view.zoom / view.fit) * 100);
    const canZoomIn = view.zoom < maxZoom(view) - ZOOM_EPSILON;
    const canZoomOut = view.zoom > minZoom(view) + ZOOM_EPSILON;
    return h.dialog
      .attrs({
        class: "docs-image-dialog not-prose bg-background text-foreground",
        "data-docs-viewer": "",
        "aria-label": `${title} image viewer`,
      })
      .style({ transformOrigin: "top left" })
      .on("close", Msg.ClosedDialog())
      .onMount(RunImageViewer({ closing: model.closing, returnFocus, expansionSource }))
      .children(
        h.header.class("flex shrink-0 flex-wrap items-center justify-between gap-3 border-b p-3").children(
          h.div.class("min-w-0 flex-1 truncate font-medium").children(title),
          h.div.class("flex items-center gap-2").children(
            h.button
              .attrs({ type: "button", class: `${VIEWER_BUTTON} disabled:opacity-40`, "aria-label": "Zoom out" })
              .disabled(!canZoomOut)
              .on("click", Msg.ClickedZoomOut())
              .children("−"),
            h.output
              .attrs({ class: "w-12 text-center text-[length:var(--ds-font-size-ui-lg)]", "aria-label": "Zoom level" })
              .children(`${zoomPercent}%`),
            h.button
              .attrs({ type: "button", class: `${VIEWER_BUTTON} disabled:opacity-40`, "aria-label": "Zoom in" })
              .disabled(!canZoomIn)
              .on("click", Msg.ClickedZoomIn())
              .children("+"),
            h.button.attrs({ type: "button", class: VIEWER_BUTTON }).on("click", Msg.ClickedFit()).children("Fit"),
            h.button
              .attrs({ type: "button", class: "rounded border p-2", "aria-label": "Close image viewer" })
              .on("click", Msg.RequestedClose())
              .children(XIcon(h, { size: 18 })),
          ),
        ),
        h.div
          .attrs({
            class: "docs-image-viewport",
            "data-panning": model.panning ? "true" : undefined,
            tabindex: "0",
            "aria-label": VIEWPORT_LABEL,
          })
          .on("keydown", viewportKey, { preventDefault: true })
          .onMount(TrackPanZoom())
          .children(
            h.img
              .attrs({ class: "docs-image-expanded", src, alt, draggable: "false" })
              .style({
                width: image.width ? `${image.width}px` : undefined,
                height: image.height ? `${image.height}px` : undefined,
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
              })
              .onMount(MeasureNaturalSize()),
          ),
      );
  },
});

/** The full-screen viewer must escape containing blocks and stacking contexts in a host document. */
const mountImageViewer = (props: ImageViewerDialogProps, onClosed: () => void) =>
  Effect.gen(function*() {
    const doc = props.expansionSource?.ownerDocument ?? document;
    const holder = yield* Effect.acquireRelease(
      Effect.sync(() => doc.body.appendChild(doc.createElement("div"))),
      (element) => Effect.sync(() => element.remove()),
    );
    yield* BrowserHost.mountEffect(ImageViewerDialog, props, holder, { head: false, onEmit: onClosed });
  });

const OpenImageViewer = Mount.makeStream(
  "OpenImageViewer",
  { args: ImageViewerOverlayProps },
  (anchor: HTMLElement, props) =>
    Stream.callback<void>((queue) => {
      const source = anchor.previousElementSibling;
      return source instanceof HTMLElement
        ? mountImageViewer({ ...props, expansionSource: source }, () => void Queue.offerUnsafe(queue, undefined))
        : Effect.void;
    }),
);

export const ImageViewerOverlay = <M>(
  h: Html.H<M>,
  props: typeof ImageViewerOverlayProps.Type,
  closed: M,
) =>
  h.span
    .attr("hidden", "")
    .onMount(OpenImageViewer(props).pipe(Mount.map(() => closed)));

// ---------------------------------------------------------------------------
// The inline image with its own viewer
// ---------------------------------------------------------------------------

const ExpandableImageProps = Schema.Struct({
  src: Schema.String,
  alt: Schema.String,
  /** Viewer header text; falls back to alt, then "Image". */
  title: Schema.optional(Schema.String),
  class: Schema.optional(Schema.String),
  loading: Schema.optional(Schema.Literals(["lazy", "eager"])),
  decoding: Schema.optional(Schema.Literals(["async", "auto", "sync"])),
  /** Overlay the corner expand glyph (default). */
  hint: Schema.optional(Schema.Boolean),
});
type ExpandableImageProps = typeof ExpandableImageProps.Type;

const ExpandableImageMessage = UiSchema.TaggedEnum({ ClickedPreview: {}, ClosedViewer: {} });

/** The label a viewer and its trigger take: the title, else the alt, else "Image". */
export const imageLabel = (title: string | undefined, alt: string) => title || alt || "Image";

/** The inline preview button and, while open, its full-screen viewer. */
export const ExpandableImage = Html.component({
  name: "ExpandableImage",
  props: ExpandableImageProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ExpandableImageMessage,
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedPreview: ($) => $.evolve({ open: true }),
    ClosedViewer: ($) => $.evolve({ open: false }),
  },
  view: (h, { open }) => {
    const { src, alt, title } = h.props;
    const label = imageLabel(title, alt);
    return Fragment(h, { slots: { children: [
      ImageExpandTrigger(h, {
        src,
        alt,
        label,
        class: h.props.class,
        loading: h.props.loading,
        decoding: h.props.decoding,
        hint: h.props.hint ?? true,
        onOpen: ExpandableImageMessage.ClickedPreview(),
      }),
      open
        ? ImageViewerOverlay(h, { src, alt, title: label, returnFocus: "source" }, ExpandableImageMessage.ClosedViewer())
        : null,
    ] } });
  },
});

/**
 * Opens the viewer for a trigger outside any Effect UI tree, such as a
 * statically published page's `[data-docs-image-expand]` button: the viewer
 * reads the src, alt and title from the trigger's data attributes, grows out
 * of it, and removes itself once it has closed.
 */
export const openImageViewer = (expansionSource: HTMLElement): void => {
  const { src = "", alt = "", title = "Image" } = expansionSource.dataset;
  const scope = Scope.makeUnsafe("sequential");
  const close = () => Effect.runFork(Scope.close(scope, Exit.void));
  Effect.runFork(
    mountImageViewer({ src, alt, title, returnFocus: "source", expansionSource }, () => queueMicrotask(close)).pipe(Scope.provide(scope)),
  );
};
