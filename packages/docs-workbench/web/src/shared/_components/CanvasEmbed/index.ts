import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Data, Effect, Queue, Schema, Stream } from "effect";
import { makeViewerMotion, ViewerEscape } from "@codecaine-ai/docs-viewer/viewer-motion";
import { validateInteractiveCanvasDocument, type InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { ExternalLinkIcon, Maximize2Icon, PencilIcon, XIcon } from "../../../../../../docs-viewer/src/effect-ui/icons";
import { Fragment } from "../../../../../../docs-viewer/src/effect-ui/view";

import { syntheticInteractiveCanvas } from "./synthetic-canvas";
import { getCanvasBySrc, IS_STATIC } from "../../../data/api";

/**
 * Read-only standalone canvas embed, wired into DocBlockRenderer through the
 * host's `canvasEmbed` slot.
 *
 *  - `src` (docs-root-relative, already bundle-canonicalized by
 *    DocBlockRenderer) loads through the serve/export canvas data layer.
 *  - `canvasId === "synthetic"` uses the bundled fixture.
 *  - loaded canvases render as inert inline previews (bare static viewer in a
 *    rounded border) that open an in-page full-screen viewer with real pan and
 *    zoom; annotation targeting (`selectable`) keeps inline clicks live so
 *    canvas objects remain selectable.
 *  - any other `canvasId` has no docs-server backing board, so it renders an
 *    honest unavailable card with a link to Canvas Studio.
 *
 * The canvas viewer itself is canvas's React component, rendered through the
 * React island in canvas-island.react.tsx by the `RenderCanvasViewer` mount.
 * No editing, no saving: this viewer is read-only by design.
 */

/** A canvas document, as a prop: it has no data encoding of its own here, so it compares by identity. */
const CanvasDocumentData = Schema.declare(
  (value: unknown): value is InteractiveCanvasDocument => typeof value === "object" && value !== null,
);

/** An element, as a prop: it compares by identity. */
const ElementData = Schema.declare((value: unknown): value is HTMLElement =>
  typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);

export const StandaloneCanvasEmbedProps = Schema.Struct({
  id: Schema.String,
  canvasId: Schema.optional(Schema.String),
  src: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  /** Named container to crop the viewer to. */
  view: Schema.optional(Schema.String),
  /** Authoring-only action; read/annotate surfaces keep the embed view-only. */
  showEditAction: Schema.optional(Schema.Boolean),
  /** Annotation targeting: the inline viewer is live and reports object clicks as `SelectedObject`. */
  selectable: Schema.optional(Schema.Boolean),
  /** Static hosts may supply validated data and open the same Docs viewer. */
  initialDocument: Schema.optional(CanvasDocumentData),
  initiallyOpen: Schema.optional(Schema.Boolean),
  /** Published pages keep their existing preview outside this tree: the viewer grows out of it and returns focus to it. */
  expansionSource: Schema.optional(ElementData),
});
export type StandaloneCanvasEmbedProps = typeof StandaloneCanvasEmbedProps.Type;

export const StandaloneCanvasEmbedEvents = UiSchema.TaggedEnum({
  /** A canvas object was clicked (annotation targeting). */
  SelectedObject: { objectId: Schema.String },
  /** The full-screen viewer closed. */
  ClosedViewer: {},
});
export type StandaloneCanvasEmbedEvents = typeof StandaloneCanvasEmbedEvents.Type;

// ---------------------------------------------------------------------------
// The board: one canvas reference, with its load and its viewer
// ---------------------------------------------------------------------------

/** Which control opened the viewer, so closing returns focus to it. */
const ViewerTrigger = Schema.Literals(["overlay", "actions", "none"]);
type ViewerTrigger = typeof ViewerTrigger.Type;

export const CanvasEmbedBoardModel = Schema.Struct({
  document: Schema.NullOr(CanvasDocumentData),
  error: Schema.NullOr(Schema.String),
  loading: Schema.Boolean,
  /** The docs API origin for Studio's sidecar deep link, read by the load in serve mode. */
  studioServer: Schema.NullOr(Schema.String),
  viewer: Schema.Literals(["closed", "open", "closing"]),
  trigger: ViewerTrigger,
});
export type CanvasEmbedBoardModel = typeof CanvasEmbedBoardModel.Type;

export const CanvasEmbedBoardMessage = UiSchema.TaggedEnum({
  SucceededLoadCanvas: { document: CanvasDocumentData, studioServer: Schema.NullOr(Schema.String) },
  FailedLoadCanvas: { reason: Schema.String },
  ClickedPreview: {},
  ClickedOpenViewer: {},
  ClickedCloseViewer: {},
  PressedViewerEscape: {},
  FinishedViewerClose: {},
  SelectedCanvasObject: { objectId: Schema.String },
});
export type CanvasEmbedBoardMessage = typeof CanvasEmbedBoardMessage.Type;

const Msg = CanvasEmbedBoardMessage;

/** A canvas sidecar could not be fetched. */
class CanvasFetchFailed extends Data.TaggedError("CanvasFetchFailed")<{ readonly reason: string }> {}

/** The React island's module could not be loaded (a stale or missing chunk). */
class CanvasIslandLoadFailed extends Data.TaggedError("CanvasIslandLoadFailed")<{ readonly cause: unknown }> {}

/** Loads a canvas sidecar and validates it. A newer load of the same board interrupts the earlier one. */
export class LoadCanvas extends Command.Service<LoadCanvas>()("docs-workbench/LoadCanvas", {
  args: { src: Schema.String },
  success: CanvasEmbedBoardMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ src }) =>
    Effect.tryPromise({
      try: () => getCanvasBySrc(src),
      catch: (error) => new CanvasFetchFailed({ reason: error instanceof Error ? error.message : "Failed to load canvas" }),
    }).pipe(
      Effect.match({
        onFailure: ({ reason }) => Msg.FailedLoadCanvas({ reason }),
        onSuccess: (payload) => {
          const validation = validateInteractiveCanvasDocument(payload.canvas);
          if (!validation.ok) return Msg.FailedLoadCanvas({ reason: validation.issues.map((issue) => issue.message).join("; ") });
          // Static exports omit the server parameter.
          return Msg.SucceededLoadCanvas({ document: validation.document, studioServer: IS_STATIC ? null : window.location.origin });
        },
      }),
    )
  );
}

/**
 * Renders canvas's React viewer into the element, through the React island,
 * and unmounts it when the element goes. The island module loads on the
 * first mount, so React and the canvas package stay out of the entry chunk.
 * New args render it again in place. While `selectable`, it reports each
 * clicked object's id.
 */
export const RenderCanvasViewer = Mount.makeStream(
  "RenderCanvasViewer",
  {
    args: {
      document: CanvasDocumentData,
      view: Schema.UndefinedOr(Schema.String),
      interactive: Schema.Boolean,
      selectable: Schema.Boolean,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<string>((queue) =>
      Effect.gen(function*() {
        const { renderCanvasViewer } = yield* Effect.tryPromise({
          try: () => import("./canvas-island.react"),
          catch: (cause) => new CanvasIslandLoadFailed({ cause }),
        });
        const island = yield* Effect.acquireRelease(
          Effect.sync(() => renderCanvasViewer(node, args, (objectId) => Queue.offerUnsafe(queue, objectId))),
          (island) => Effect.sync(() => island.unmount()),
        );
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => island.update(next))).pipe(Effect.forkScoped);
      }).pipe(
        // The frame stays empty; the rest of the embed keeps working.
        Effect.catchTag("CanvasIslandLoadFailed", ({ cause }) => Effect.logError("The canvas viewer did not load", cause)),
      )
    ),
);

/** The trigger a closed viewer returns focus to, inside the preview. */
const triggerElement = (preview: HTMLElement | null, trigger: ViewerTrigger): HTMLElement | null => {
  if (!preview || trigger === "none") return null;
  const selector = trigger === "overlay" ? ":scope > button" : ":scope > [data-docs-grip-anchor] > button";
  return preview.querySelector<HTMLElement>(selector);
};

/**
 * The full-screen viewer's life while it is mounted: it grows out of the
 * preview (the element just before it, or `expansionSource`) and locks the
 * page scroll. When `closing` turns true, the drawing shrinks back onto the
 * inline drawing and it reports `"closed"`. On unmount it unlocks the scroll
 * and returns focus to the trigger (or `expansionSource`).
 */
export const RunCanvasViewer = Mount.makeStream(
  "RunCanvasViewer",
  {
    args: {
      closing: Schema.Boolean,
      trigger: ViewerTrigger,
      expansionSource: Schema.UndefinedOr(ElementData),
      contentAspect: Schema.UndefinedOr(Schema.Number),
    },
  },
  (viewer: HTMLElement, args, changes) =>
    Stream.callback<"closed">(Effect.fnUntraced(function*(queue) {
      const preview = viewer.previousElementSibling instanceof HTMLElement ? viewer.previousElementSibling : null;
      const source = args.expansionSource ?? preview;
      const returnTo = args.expansionSource ?? triggerElement(preview, args.trigger);
      const motion = makeViewerMotion();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previousOverflow = document.body.style.overflow;
          document.body.style.overflow = "hidden";
          motion.captureOrigin(source);
          motion.animateOpen(viewer);
          return previousOverflow;
        }),
        (previousOverflow) =>
          Effect.sync(() => {
            motion.cancel();
            document.body.style.overflow = previousOverflow;
            returnTo?.focus();
          }),
      );
      yield* Stream.runForEach(changes, ({ closing, contentAspect }) =>
        Effect.sync(() => {
          if (!closing) return;
          // The drawing lands on the inline drawing, and the header and page fade around it.
          const stage = viewer.lastElementChild;
          motion.animateClose(viewer, source, () => Queue.offerUnsafe(queue, "closed"), {
            content: stage?.firstElementChild instanceof HTMLElement ? stage.firstElementChild : null,
            contentAspect,
          });
        })).pipe(Effect.forkScoped);
    })),
);

const CARD_CLASS =
  "not-prose my-4 rounded border border-[color:var(--docs-canvas-border,var(--border))] bg-background p-4 text-ui-lg";
const FRAME_CLASS =
  "not-prose my-4 overflow-hidden rounded-[var(--docs-canvas-radius,var(--radius,2px))] border-[length:var(--docs-canvas-border-width,1px)] border-[color:var(--docs-canvas-border,var(--border))] bg-[color:var(--docs-canvas-bg,transparent)] p-[var(--docs-canvas-padding,0px)]";
const OVERLAY_CLASS =
  "absolute inset-0 z-10 cursor-zoom-in rounded-[var(--docs-canvas-radius,var(--radius,2px))] outline-none focus-visible:ring-[length:var(--ds-border-width-focus)] focus-visible:ring-ring focus-visible:ring-offset-[length:var(--ds-focus-ring-offset)]";

const STUDIO_ORIGIN = typeof __CANVAS_STUDIO_URL__ !== "undefined" ? __CANVAS_STUDIO_URL__ : "http://localhost:3999";

/** Studio's root, or its sidecar deep link with the docs API origin in serve mode. Links without a src stay at the plain root. */
const studioEditHref = (src: string | undefined, server: string | null): string => {
  const url = new URL("/", STUDIO_ORIGIN);
  if (src) {
    url.searchParams.set("src", src);
    if (!IS_STATIC && server !== null) url.searchParams.set("server", server);
  }
  return url.toString();
};

// The viewer shows the block's title over the board's own. One object per
// document and title, so the island's memoized viewer re-renders only when
// either changes.
const titled = new WeakMap<InteractiveCanvasDocument, { readonly title: string | undefined; readonly document: InteractiveCanvasDocument }>();
const viewerDocumentOf = (document: InteractiveCanvasDocument, title: string | undefined): InteractiveCanvasDocument => {
  const cached = titled.get(document);
  if (cached && cached.title === title) return cached.document;
  const next = title === undefined ? document : { ...document, title };
  titled.set(document, { title, document: next });
  return next;
};

const initialBoardDocument = (props: StandaloneCanvasEmbedProps): InteractiveCanvasDocument | null =>
  props.initialDocument ?? (props.canvasId === "synthetic" && !props.src ? syntheticInteractiveCanvas : null);

const openViewer = (model: CanvasEmbedBoardModel, trigger: ViewerTrigger): CanvasEmbedBoardModel =>
  model.viewer === "closed" ? { ...model, viewer: "open", trigger } : model;

const CanvasEmbedBoardDef = Html.component({
  name: "CanvasEmbedBoard",
  props: StandaloneCanvasEmbedProps,
  model: CanvasEmbedBoardModel,
  message: CanvasEmbedBoardMessage,
  events: StandaloneCanvasEmbedEvents,
});

/** One canvas reference, without its Layer: it requires the `LoadCanvas` Command. A test provides a fake. */
export const CanvasEmbedBoardNoDeps = CanvasEmbedBoardDef.make({
  init: ($) => {
    const { src, initiallyOpen } = $.props;
    const first = $.set({
      document: initialBoardDocument($.props),
      error: null,
      loading: src !== undefined && src !== "",
      studioServer: null,
      viewer: initiallyOpen ? "open" : "closed",
      trigger: "none",
    });
    return src ? first.run(LoadCanvas.make({ src })) : first;
  },
  update: {
    SucceededLoadCanvas: ($, { document, studioServer }) => $.evolve({ document, studioServer, loading: false, error: null }),
    FailedLoadCanvas: ($, { reason }) => $.evolve({ error: reason, loading: false }),
    ClickedPreview: ($) => $.set(openViewer($.model, "overlay")),
    ClickedOpenViewer: ($) => $.set(openViewer($.model, "actions")),
    ClickedCloseViewer: ($) => ($.model.viewer === "open" ? $.evolve({ viewer: "closing" }) : $.model),
    PressedViewerEscape: ($) => ($.model.viewer === "open" ? $.evolve({ viewer: "closing" }) : $.model),
    FinishedViewerClose: ($) => $.evolve({ viewer: "closed" }).emit(StandaloneCanvasEmbedEvents.ClosedViewer()),
    SelectedCanvasObject: ($, { objectId }) => $.emit(StandaloneCanvasEmbedEvents.SelectedObject({ objectId })),
  },
  subscriptions: ({ model }) => [ViewerEscape(model.viewer === "open", Msg.PressedViewerEscape())],
  view: (h, model) => {
    const { id, canvasId, src, title, view, expansionSource } = h.props;
    const showEditAction = h.props.showEditAction ?? false;
    const selectable = h.props.selectable ?? false;

    if (canvasId && canvasId !== "synthetic" && !src) {
      return h.section
        .attrs({ class: CARD_CLASS, "data-docs-block-type": "canvas", "data-source-id": id, "data-canvas-id": canvasId })
        .children(
          h.div.attrs({ "data-docs-grip-anchor": "", class: "font-medium text-foreground" }).children(title ?? canvasId),
          h.div.class("mt-1 text-muted-foreground").children(
            `This block references central board "${canvasId}", which isn't stored in this docs repo — canvas embeds render from .canvas.json sidecars in the docs tree.`,
          ),
          IS_STATIC
            ? null
            : h.a
              .attrs({
                href: new URL("/", STUDIO_ORIGIN).toString(),
                target: "_blank",
                rel: "noreferrer",
                class: "mt-3 inline-flex h-8 items-center gap-2 rounded border px-2.5 text-ui-lg font-medium text-foreground hover:bg-muted",
              })
              .children(ExternalLinkIcon(h, { class: "h-4 w-4" }), "Open Canvas Studio"),
        );
    }

    if (model.error !== null) {
      return h.section
        .attrs({ class: CARD_CLASS, "data-docs-block-type": "canvas", "data-source-id": id })
        .children(
          h.div.attrs({ "data-docs-grip-anchor": "", class: "font-medium text-destructive" }).children("Canvas failed to load"),
          h.div.class("mt-1 text-muted-foreground").children(model.error),
        );
    }

    if (model.document === null) {
      const detail = src
        ? model.loading ? "Loading canvas..." : "Canvas cannot load."
        : canvasId
        ? `Canvas "${canvasId}" could not load.`
        : "Canvas block is missing a src or canvasId.";
      return h.section
        .attrs({ class: `${CARD_CLASS} text-muted-foreground`, "data-docs-block-type": "canvas", "data-source-id": id })
        .children(detail);
    }

    const viewerDocument = viewerDocumentOf(model.document, title);
    const viewerTitle = viewerDocument.title ?? viewerDocument.id;
    const size = viewerDocument.size;
    const editHref = showEditAction ? studioEditHref(src, model.studioServer) : undefined;
    const editLink = (className: string) =>
      h.a
        .attrs({
          href: editHref,
          target: "_blank",
          rel: "noreferrer",
          "aria-label": "Edit in Canvas",
          title: "Edit in Canvas (opens in a new window)",
          class: className,
        })
        .children(PencilIcon(h, { class: "h-4 w-4" }), "Edit in Canvas");

    // Inline renders are always the bare static viewer inside this embed's
    // single rounded border. Every frame value rides a style-rail token
    // (theme/theme-folders.ts "canvas") with the stock value as its literal
    // fallback. The bare viewer fills its parent, so the frame owns the
    // height, from the board's aspect ratio. React owns the frame's children.
    const inlineViewer = h.div
      .attrs({ "data-canvas-frame": "true", class: FRAME_CLASS })
      .style({ aspectRatio: `${size?.width ?? 16} / ${size?.height ?? 9}` })
      .onMount(
        RenderCanvasViewer({ document: viewerDocument, view, interactive: false, selectable }).pipe(
          Mount.map((objectId) => Msg.SelectedCanvasObject({ objectId })),
        ),
      );

    const preview = h.div
      .attrs({ class: "group relative", "data-docs-block-type": "canvas", "data-source-id": id, "data-canvas-id": canvasId })
      .children(
        selectable ? inlineViewer : null,
        selectable ? null : h.div.attrs({ inert: "", "aria-hidden": "true", class: "pointer-events-none" }).children(inlineViewer),
        selectable
          ? null
          : h.button
            .attrs({
              type: "button",
              "aria-label": `Open ${viewerTitle} in full-screen viewer`,
              title: "Open full-screen viewer",
              class: OVERLAY_CLASS,
            })
            .on("click", Msg.ClickedPreview()),
        h.div
          .attrs({
            "data-docs-grip-anchor": "",
            class: "absolute right-2 top-6 z-raised flex items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100",
          })
          .children(
            showEditAction
              ? editLink("inline-flex h-8 items-center gap-2 rounded border bg-background/90 px-2.5 text-ui-lg font-medium text-foreground backdrop-blur-glass hover:bg-muted")
              : null,
            h.button
              .attrs({
                type: "button",
                "aria-label": "Open canvas viewer",
                title: "Open full-screen viewer",
                class: "inline-flex h-8 w-8 items-center justify-center rounded border bg-background/90 text-foreground backdrop-blur-glass hover:bg-muted",
              })
              .on("click", Msg.ClickedOpenViewer())
              .children(Maximize2Icon(h, { class: "h-4 w-4" })),
          ),
      );

    // The viewer was a portal to document.body in React. Here it is the
    // preview's next sibling, fixed over the page (as docs-viewer's image viewer).
    const fullscreenViewer = model.viewer === "closed"
      ? null
      : h.div
        .attrs({
          role: "dialog",
          "aria-label": `${viewerTitle} canvas viewer`,
          "data-docs-viewer": "",
          class: "fixed inset-[var(--docs-viewer-inset,0)] z-[100] flex flex-col bg-background",
        })
        .style({ transformOrigin: "top left" })
        .onMount(
          RunCanvasViewer({
            closing: model.viewer === "closing",
            trigger: model.trigger,
            expansionSource,
            contentAspect: size ? size.width / size.height : undefined,
          }).pipe(Mount.map(() => Msg.FinishedViewerClose())),
        )
        .children(
          h.header.class("flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-background px-4").children(
            h.div.class("min-w-0").children(
              h.div.class("text-ui-2xs font-medium uppercase tracking-micro text-muted-foreground").children("Canvas viewer"),
              h.div.class("truncate text-ui-lg font-medium").children(viewerTitle),
            ),
            h.div.class("flex items-center gap-2").children(
              showEditAction
                ? editLink("inline-flex h-9 items-center gap-2 rounded border px-3 text-ui-lg font-medium text-foreground hover:bg-muted")
                : null,
              h.button
                .attrs({
                  type: "button",
                  "aria-label": "Close canvas viewer",
                  title: "Close",
                  class: "inline-flex h-9 w-9 items-center justify-center rounded border text-foreground hover:bg-muted",
                })
                .on("click", Msg.ClickedCloseViewer())
                .children(XIcon(h, { class: "h-4 w-4" })),
            ),
          ),
          h.div.class("min-h-0 flex-1 bg-muted/30 p-4").onMount(
            RenderCanvasViewer({ document: viewerDocument, view, interactive: true, selectable }).pipe(
              Mount.map((objectId) => Msg.SelectedCanvasObject({ objectId })),
            ),
          ),
        );

    return Fragment(h, { slots: { children: [preview, fullscreenViewer] } });
  },
});

export const CanvasEmbedBoard = CanvasEmbedBoardNoDeps.pipe(Component.provide(LoadCanvas.layer));

// ---------------------------------------------------------------------------
// The embed: one board per canvas reference
// ---------------------------------------------------------------------------

const StandaloneCanvasEmbedMessage = UiSchema.TaggedEnum({
  SelectedBoardObject: { objectId: Schema.String },
  ClosedBoardViewer: {},
});

/** The board's key: a new `src` or `canvasId` mounts a fresh board, which loads again and starts closed. */
const boardKey = (props: StandaloneCanvasEmbedProps) => (props.src ? `sidecar:${props.src}` : `board:${props.canvasId ?? ""}`);

/**
 * The canvas embed. Its content is the board of the current reference: the
 * card or the preview, and while open the full-screen viewer beside it.
 */
export const StandaloneCanvasEmbed = Html.component({
  name: "StandaloneCanvasEmbed",
  props: StandaloneCanvasEmbedProps,
  model: Schema.Null,
  message: StandaloneCanvasEmbedMessage,
  events: StandaloneCanvasEmbedEvents,
}).make({
  init: () => null,
  update: {
    SelectedBoardObject: ($, { objectId }) => $.emit(StandaloneCanvasEmbedEvents.SelectedObject({ objectId })),
    ClosedBoardViewer: ($) => $.emit(StandaloneCanvasEmbedEvents.ClosedViewer()),
  },
  view: (h) =>
    CanvasEmbedBoard(h, {
      key: boardKey(h.props),
      props: h.props,
      onEmit: {
        SelectedObject: ({ objectId }) => StandaloneCanvasEmbedMessage.SelectedBoardObject({ objectId }),
        ClosedViewer: () => StandaloneCanvasEmbedMessage.ClosedBoardViewer(),
      },
    }),
});
