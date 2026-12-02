import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Data, Effect, Queue, Schema, Stream } from "effect";
import { makeViewerMotion, ViewerEscape } from "@codecaine-ai/docs-viewer/viewer-motion";
import { PanZoom } from "@codecaine-ai/docs-viewer/pan-zoom";
import {
  layoutSequence,
  SequenceDiagram,
  SequenceTextBackend,
  validateSequenceDocument,
  type SequenceDocument,
} from "@codecaine-ai/sequence";
import { ExternalLinkIcon, Maximize2Icon, XIcon } from "../../../../../../docs-viewer/src/effect-ui/icons";
import { Fragment } from "../../../../../../docs-viewer/src/effect-ui/view";

import { getSequenceBySrc, IS_STATIC } from "../../../data/api";
import "./styles.css";

/**
 * Read-only standalone sequence embed, wired into DocBlockRenderer through
 * the host's `sequenceEmbed` slot: the sequence counterpart of
 * `StandaloneCanvasEmbed`.
 *
 *  - `src` (docs-root-relative, already bundle-canonicalized by
 *    DocBlockRenderer) loads through the serve/export sequence data layer,
 *    validates with `validateSequenceDocument`, and renders with sequence's
 *    read-only `SequenceDiagram`, inline and in a full-screen pan/zoom viewer.
 *  - a `sequenceId` without a `src` references a diagram living in Sequence
 *    Studio, which exposes no preview endpoints, so this renders a plain
 *    "Open in Sequence Studio" affordance (build define
 *    `__SEQUENCE_STUDIO_URL__`, default http://localhost:3998).
 *
 * No editing, no saving: this viewer is read-only by design.
 */

/**
 * A sequence document, as a prop: validated by `validateSequenceDocument` where
 * it comes in, and compared by identity here.
 */
const SequenceDocumentData = Schema.declare(
  (value: unknown): value is SequenceDocument => typeof value === "object" && value !== null,
);

/** An element, as a prop: it compares by identity. */
const ElementData = Schema.declare((value: unknown): value is HTMLElement =>
  typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);

export const StandaloneSequenceEmbedProps = Schema.Struct({
  id: Schema.String,
  sequenceId: Schema.optional(Schema.String),
  src: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  /** Static hosts reuse this UI without a workbench transport. */
  initialDocument: Schema.optional(SequenceDocumentData),
  initiallyOpen: Schema.optional(Schema.Boolean),
  /** Published pages keep their existing preview outside this tree: the viewer grows out of it and returns focus to it. */
  expansionSource: Schema.optional(ElementData),
});
export type StandaloneSequenceEmbedProps = typeof StandaloneSequenceEmbedProps.Type;

export const StandaloneSequenceEmbedEvents = UiSchema.TaggedEnum({
  /** The full-screen viewer closed. */
  ClosedViewer: {},
});
export type StandaloneSequenceEmbedEvents = typeof StandaloneSequenceEmbedEvents.Type;

// ---------------------------------------------------------------------------
// The diagram: one sequence reference, with its load and its viewer
// ---------------------------------------------------------------------------

export const SequenceEmbedDiagramModel = Schema.Struct({
  document: Schema.NullOr(SequenceDocumentData),
  error: Schema.NullOr(Schema.String),
  loading: Schema.Boolean,
  viewer: Schema.Literals(["closed", "open", "closing"]),
  /** The dialog is showing, so the pan/zoom viewport has a size to fit. */
  shown: Schema.Boolean,
  /** The text-measure version the frame size was laid out with. */
  metricsVersion: Schema.Number,
});
export type SequenceEmbedDiagramModel = typeof SequenceEmbedDiagramModel.Type;

export const SequenceEmbedDiagramMessage = UiSchema.TaggedEnum({
  SucceededLoadSequence: { document: SequenceDocumentData },
  FailedLoadSequence: { reason: Schema.String },
  ClickedPreview: {},
  ClickedCloseViewer: {},
  PressedViewerEscape: {},
  ShowedViewer: {},
  FinishedViewerClose: {},
  ClosedDialog: {},
  ChangedTextMetrics: { version: Schema.Number },
});
export type SequenceEmbedDiagramMessage = typeof SequenceEmbedDiagramMessage.Type;

const Msg = SequenceEmbedDiagramMessage;

/** A sequence sidecar could not be fetched. */
class SequenceFetchFailed extends Data.TaggedError("SequenceFetchFailed")<{ readonly reason: string }> {}

/** Loads a sequence sidecar and validates it. A newer load of the same diagram interrupts the earlier one. */
export class LoadSequence extends Command.Service<LoadSequence>()("docs-workbench/LoadSequence", {
  args: { src: Schema.String },
  success: SequenceEmbedDiagramMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ src }) =>
    Effect.tryPromise({
      try: () => getSequenceBySrc(src),
      catch: (error) => new SequenceFetchFailed({ reason: error instanceof Error ? error.message : "Failed to load sequence" }),
    }).pipe(
      Effect.match({
        onFailure: ({ reason }) => Msg.FailedLoadSequence({ reason }),
        onSuccess: (payload) => {
          const validation = validateSequenceDocument(payload.sequence);
          if (!validation.ok) return Msg.FailedLoadSequence({ reason: validation.errors.join("; ") });
          return Msg.SucceededLoadSequence({ document: payload.sequence as SequenceDocument });
        },
      }),
    )
  );
}

/**
 * Shows the non-modal dialog while it is mounted: it grows out of the
 * preview button (the one in the section just before it, or
 * `expansionSource`), locks the page scroll and reports `"shown"`. When
 * `closing` turns true, the diagram shrinks back onto the inline diagram and
 * it reports `"closed"`. On unmount it closes the dialog, unlocks the scroll
 * and returns focus to the preview.
 */
const RunSequenceViewer = Mount.makeStream(
  "RunSequenceViewer",
  { args: { closing: Schema.Boolean, expansionSource: Schema.UndefinedOr(ElementData) } },
  (dialog: HTMLDialogElement, args, changes) =>
    Stream.callback<"shown" | "closed">(Effect.fnUntraced(function*(queue) {
      const section = dialog.previousElementSibling;
      const source = args.expansionSource ?? section?.querySelector<HTMLElement>("button.docs-sequence-preview-button") ?? null;
      const motion = makeViewerMotion();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previousOverflow = document.body.style.overflow;
          dialog.show();
          motion.captureOrigin(source);
          motion.animateOpen(dialog);
          document.body.style.overflow = "hidden";
          Queue.offerUnsafe(queue, "shown");
          return previousOverflow;
        }),
        (previousOverflow) =>
          Effect.sync(() => {
            motion.cancel();
            dialog.close();
            document.body.style.overflow = previousOverflow;
            source?.focus();
          }),
      );
      yield* Stream.runForEach(changes, ({ closing }) =>
        Effect.sync(() => {
          if (!closing) return;
          // The diagram lands on the inline diagram, and the header and page fade around it.
          motion.animateClose(dialog, source, () => Queue.offerUnsafe(queue, "closed"), {
            content: dialog.querySelector<HTMLElement>(".docs-sequence-expanded"),
            target: source?.querySelector<HTMLElement>("svg.sequence-diagram") ?? source,
          });
        })).pipe(Effect.forkScoped);
    })),
);

/**
 * Keeps a press on the preview button from reaching the editor around the
 * embed (a doc editor node view selects its block on mousedown and click).
 * The Effect UI handlers run first, at the root in the capture phase.
 */
const IsolatePreviewPresses = Mount.makeStream(
  "IsolatePreviewPresses",
  {},
  (button: HTMLElement) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const stop = (event: Event) => event.stopPropagation();
          button.addEventListener("mousedown", stop);
          button.addEventListener("click", stop);
          return stop;
        }),
        (stop) =>
          Effect.sync(() => {
            button.removeEventListener("mousedown", stop);
            button.removeEventListener("click", stop);
          }),
      )
    ),
);

const STUDIO_ORIGIN = typeof __SEQUENCE_STUDIO_URL__ !== "undefined" ? __SEQUENCE_STUDIO_URL__ : "http://localhost:3998";

// The viewer shows the block's title over the diagram's own, sized by the
// layout with the text metrics of now. One object per document, title and
// metrics version, so the diagrams re-render only when one changes.
type Framed = { readonly document: SequenceDocument; readonly width: number; readonly height: number };
const framed = new WeakMap<SequenceDocument, { readonly title: string | undefined; readonly version: number; readonly value: Framed }>();
const framedOf = (diagram: SequenceDocument, title: string | undefined, version: number): Framed => {
  const cached = framed.get(diagram);
  if (cached && cached.title === title && cached.version === version) return cached.value;
  const titled = cached && cached.title === title
    ? cached.value.document
    : title === undefined ? diagram : { ...diagram, title };
  const { width, height } = layoutSequence(titled);
  const value = { document: titled, width, height };
  framed.set(diagram, { title, version, value });
  return value;
};

const requestClose = (model: SequenceEmbedDiagramModel): SequenceEmbedDiagramModel =>
  model.viewer === "open" ? { ...model, viewer: "closing" } : model;

const VIEWER_BUTTON = "rounded border px-3 py-1";
const VIEWPORT_LABEL = "Sequence diagram. Drag or use arrow keys to pan; scroll or press plus and minus to zoom; 0 fits.";

const SequenceEmbedDiagramDef = Html.component({
  name: "SequenceEmbedDiagram",
  props: StandaloneSequenceEmbedProps,
  model: SequenceEmbedDiagramModel,
  message: SequenceEmbedDiagramMessage,
  events: StandaloneSequenceEmbedEvents,
});

/**
 * One sequence reference, without its Layers: it requires the `LoadSequence`
 * Command and sequence's `SequenceTextBackend`. A test provides fakes.
 */
export const SequenceEmbedDiagramNoDeps = SequenceEmbedDiagramDef.make({
  init: ($) => {
    const { src, initialDocument, initiallyOpen } = $.props;
    const first = $.set({
      document: initialDocument ?? null,
      error: null,
      loading: src !== undefined && src !== "",
      viewer: initiallyOpen ? "open" : "closed",
      shown: false,
      metricsVersion: 0,
    });
    return src ? first.run(LoadSequence.make({ src })) : first;
  },
  update: {
    SucceededLoadSequence: ($, { document }) => $.evolve({ document, loading: false, error: null }),
    FailedLoadSequence: ($, { reason }) => $.evolve({ error: reason, loading: false }),
    ClickedPreview: ($) => ($.model.viewer === "closed" ? $.evolve({ viewer: "open", shown: false }) : $.model),
    ClickedCloseViewer: ($) => $.set(requestClose($.model)),
    PressedViewerEscape: ($) => $.set(requestClose($.model)),
    ShowedViewer: ($) => $.evolve({ shown: true }),
    FinishedViewerClose: ($) =>
      $.evolve({ viewer: "closed", shown: false }).emit(StandaloneSequenceEmbedEvents.ClosedViewer()),
    // The dialog closed some other way.
    ClosedDialog: ($) =>
      $.model.viewer === "closed"
        ? $.model
        : $.evolve({ viewer: "closed", shown: false }).emit(StandaloneSequenceEmbedEvents.ClosedViewer()),
    ChangedTextMetrics: ($, { version }) => $.evolve({ metricsVersion: version }),
  },
  subscriptions: ({ model }) => [
    // Text widths change when the bundled fonts arrive: the full-screen frame is sized again.
    Subscription.make(
      "text-metrics",
      Stream.unwrap(Effect.map(SequenceTextBackend, (backend) => backend.versions)).pipe(
        Stream.map((version) => Msg.ChangedTextMetrics({ version })),
      ),
    ),
    ViewerEscape(model.viewer === "open", Msg.PressedViewerEscape()),
  ],
  view: (h, model) => {
    const { id, sequenceId, src, title, expansionSource } = h.props;

    if (sequenceId && !src) {
      return h.section
        .attrs({
          class: "not-prose my-4 flex items-center justify-between gap-3 rounded border border-[color:var(--docs-sequence-border,var(--border))] bg-background p-4 text-ui-lg",
          "data-docs-block-type": "sequence",
          "data-source-id": id,
          "data-sequence-id": sequenceId,
        })
        .children(
          h.div.class("min-w-0").children(
            h.div.class("text-ui-2xs font-medium uppercase tracking-micro text-muted-foreground").children("Sequence diagram"),
            h.div.class("truncate font-medium").children(title ?? sequenceId),
          ),
          IS_STATIC
            ? null
            : h.a
              .attrs({
                href: new URL("/", STUDIO_ORIGIN).toString(),
                target: "_blank",
                rel: "noreferrer",
                class: "inline-flex h-8 shrink-0 items-center gap-2 rounded border px-2.5 text-ui-lg font-medium text-foreground hover:bg-muted",
              })
              .children(ExternalLinkIcon(h, { class: "h-4 w-4" }), "Open in Sequence Studio"),
        );
    }

    if (model.error !== null) {
      return h.section
        .attrs({
          class: "not-prose my-4 rounded border border-[color:var(--docs-sequence-border,var(--border))] bg-background p-4 text-ui-lg",
          "data-docs-block-type": "sequence",
          "data-source-id": id,
        })
        .children(
          h.div.attrs({ "data-docs-grip-anchor": "", class: "font-medium text-destructive" }).children("Sequence failed to load"),
          h.div.class("mt-1 text-muted-foreground").children(model.error),
        );
    }

    if (model.document === null) {
      const detail = src
        ? model.loading ? "Loading sequence..." : "Sequence cannot load."
        : "Sequence block is missing a src or sequenceId.";
      return h.section
        .attrs({
          class: "not-prose my-4 rounded border border-[color:var(--docs-sequence-border,var(--border))] bg-background p-4 text-ui-lg text-muted-foreground",
          "data-docs-block-type": "sequence",
          "data-source-id": id,
        })
        .children(detail);
    }

    const frame = framedOf(model.document, title, model.metricsVersion);
    const viewerTitle = frame.document.title ?? "Sequence diagram";

    const preview = h.section
      .attrs({ class: "not-prose my-4 docs-sequence-preview", "data-docs-block-type": "sequence", "data-source-id": id })
      .children(
        h.button
          .attrs({
            type: "button",
            class: "docs-sequence-preview-button",
            "aria-label": `Open ${viewerTitle} in full-screen viewer`,
          })
          .on("click", Msg.ClickedPreview())
          .onMount(IsolatePreviewPresses())
          .children(
            SequenceDiagram(h, { key: "preview", props: { document: frame.document } }),
            h.span.class("docs-sequence-expand").children(Maximize2Icon(h, { size: 14 }), " View larger"),
          ),
      );

    // The dialog was a portal to document.body in React. Here it is the
    // preview's next sibling; its CSS fixes it over the page. PanZoom owns
    // the view; the dialog and every control are drawn here. It sits inside
    // the page's `.docs-markdown.prose`, so it restores the body's type
    // (1rem, leading-ui) that the portal inherited.
    const dialog = model.viewer === "closed"
      ? null
      : PanZoom(h, {
        props: { contentWidth: frame.width, contentHeight: frame.height, enabled: model.shown },
        view: (panZoom) =>
          h.dialog
            .attrs({
              class: "docs-sequence-dialog not-prose bg-background text-foreground text-[1rem] leading-ui",
              "data-docs-viewer": "",
              "aria-label": `${viewerTitle} sequence viewer`,
            })
            .style({ transformOrigin: "top left" })
            .on("close", Msg.ClosedDialog())
            .onMount(
              RunSequenceViewer({ closing: model.viewer === "closing", expansionSource }).pipe(
                Mount.map((report) => (report === "shown" ? Msg.ShowedViewer() : Msg.FinishedViewerClose())),
              ),
            )
            .children(
              h.header.class("flex shrink-0 flex-wrap items-center justify-between gap-3 border-b p-3").children(
                h.div.class("min-w-0 flex-1 truncate font-medium").children(viewerTitle),
                h.div.class("flex items-center gap-2").children(
                  panZoom.zoomOut(h.button)
                    .attrs({ class: `${VIEWER_BUTTON} disabled:opacity-40`, "aria-label": "Zoom out" })
                    .children("−"),
                  h.output
                    .attrs({ class: "w-12 text-center text-ui-lg", "aria-label": "Zoom level" })
                    .children(`${panZoom.zoomPercent}%`),
                  panZoom.zoomIn(h.button)
                    .attrs({ class: `${VIEWER_BUTTON} disabled:opacity-40`, "aria-label": "Zoom in" })
                    .children("+"),
                  panZoom.fit(h.button).attrs({ class: VIEWER_BUTTON }).children("Fit"),
                  h.button
                    .attrs({ type: "button", class: "rounded border p-2", "aria-label": "Close sequence viewer" })
                    .on("click", Msg.ClickedCloseViewer())
                    .children(XIcon(h, { size: 18 })),
                ),
              ),
              panZoom.viewport(h.div)
                .attrs({ class: "docs-sequence-viewport", "aria-label": VIEWPORT_LABEL })
                .children(
                  panZoom.content(h.div).class("docs-sequence-expanded").children(
                    SequenceDiagram(h, { key: "expanded", props: { document: frame.document } }),
                  ),
                ),
            ),
      });

    return Fragment(h, { slots: { children: [preview, dialog] } });
  },
});

export const SequenceEmbedDiagram = SequenceEmbedDiagramNoDeps.pipe(
  Component.provide([LoadSequence.layer, SequenceTextBackend.layer]),
);

// ---------------------------------------------------------------------------
// The embed: one diagram per sequence reference
// ---------------------------------------------------------------------------

const StandaloneSequenceEmbedMessage = UiSchema.TaggedEnum({ ClosedDiagramViewer: {} });

/**
 * The sequence embed. Its content is the diagram of the current reference:
 * the card or the preview, and while open the full-screen viewer beside it.
 * A new `src` mounts a fresh diagram, which loads again and starts closed.
 */
export const StandaloneSequenceEmbed = Html.component({
  name: "StandaloneSequenceEmbed",
  props: StandaloneSequenceEmbedProps,
  model: Schema.Null,
  message: StandaloneSequenceEmbedMessage,
  events: StandaloneSequenceEmbedEvents,
}).make({
  init: () => null,
  update: {
    ClosedDiagramViewer: ($) => $.emit(StandaloneSequenceEmbedEvents.ClosedViewer()),
  },
  view: (h) =>
    SequenceEmbedDiagram(h, {
      key: h.props.src ? `sidecar:${h.props.src}` : "document",
      props: h.props,
      onEmit: { ClosedViewer: () => StandaloneSequenceEmbedMessage.ClosedDiagramViewer() },
    }),
});
