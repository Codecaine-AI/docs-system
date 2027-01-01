import { Mount, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { Maximize2Icon, XIcon } from "../../effect-ui/icons";
import { decodeEntities } from "../../lib/decode-entities";
import { fitHtmlScale, inlineHtmlLayout, measureScrollbarWidth, HTML_FRAME_BRIDGE, HTML_FRAME_BRIDGE_HASH } from "./html-frame";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { STRUCTURAL_OPS, blockAttrs, stringProp } from "../../render/descriptor-helpers";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { atomBlockNode } from "../../editor/core/node-helpers";
import {
  MEDIA_FOCUS_RING,
  MEDIA_GHOST_BUTTON,
  MEDIA_HEAD_CLASSES,
  MEDIA_HEAD_TEXT,
  MEDIA_PANEL_CLASS,
  MEDIA_PANEL_FILL,
} from "./media-panel";
import { CLOSE_MS, makeViewerMotion } from "./viewer-motion";

export const DocHtml = atomBlockNode("docHtml");

/**
 * The bridge is hash-authorized; author scripts still require explicit opt-in.
 * The base sheet makes the artifact follow the PAGE theme, not the OS: an
 * iframe's prefers-color-scheme tracks the OS, so the host writes the page's
 * scheme into `color-scheme` and gives the iframe element the same one (a
 * match keeps the frame transparent, so the artifact sits on the panel fill).
 * Text defaults to the scheme's ink.
 */
export function htmlEmbedDocument(html: string, allowScripts = false, colorScheme: HtmlColorScheme = "light"): string {
  const policy = `default-src 'none'; script-src ${allowScripts ? "'unsafe-inline'" : "'sha256-" + HTML_FRAME_BRIDGE_HASH + "'"}; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html{color-scheme:${colorScheme};background:transparent}body{margin:0;padding:0;box-sizing:border-box;font:15px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;color:CanvasText}img,svg,video{max-width:100%}</style><script>${HTML_FRAME_BRIDGE}</script></head><body>${html}</body></html>`;
}

export type HtmlColorScheme = "light" | "dark";

// One document per artifact, scheme and script setting: a render with the
// same inputs reuses the string, so the frame's srcdoc compares in one step.
const documents = new Map<string, Map<string, string>>();
const embedDocumentOf = (html: string, allowScripts: boolean, colorScheme: HtmlColorScheme): string => {
  const variant = `${allowScripts}:${colorScheme}`;
  let byHtml = documents.get(variant);
  if (byHtml === undefined) documents.set(variant, (byHtml = new Map()));
  let source = byHtml.get(html);
  if (source === undefined) {
    if (byHtml.size >= 4) byHtml.delete(byHtml.keys().next().value!);
    source = htmlEmbedDocument(html, allowScripts, colorScheme);
    byHtml.set(html, source);
  }
  return source;
};

const HTML_PANEL_CLASSES = `min-w-0 p-3 rounded-[var(--radius,var(--ds-radius-base))] border border-[color:var(--docs-rule,var(--ds-color-border-default))] ${MEDIA_PANEL_CLASS} ${MEDIA_PANEL_FILL}`;
const HTML_BUTTON_CLASSES = `${MEDIA_GHOST_BUTTON} ${MEDIA_FOCUS_RING}`;
const HTML_FRAME_CLASSES = "block border-0 bg-transparent";
// Decode only the bounded name, once, as text. Static export has no DOM,
// and the host must never parse the artifact as live markup.
function drawingName(html: string): string | undefined {
  const start = html.slice(0, 8192);
  const attribute = /<(?:svg|figure|canvas)\b[^>]*?\saria-label\s*=\s*(?:"([^"]{1,256})"|'([^']{1,256})')/i.exec(start);
  const label = decodeEntities(attribute?.[1] ?? attribute?.[2] ?? "").trim();
  if (label) return label.replace(/\s+/g, " ");
  const text = /<(title|h1)\b[^>]*>([^<]{1,256})<\/\1>/i.exec(start)?.[2];
  return text && decodeEntities(text).trim().replace(/\s+/g, " ");
}

const EXPAND_LABEL = "Expand HTML content";
/** How long after close the inline scroll position is restored on a remeasure. */
export const RESTORE_WINDOW_MS = CLOSE_MS + 500;

const Size = Schema.Struct({ width: Schema.Number, height: Schema.Number });
type Size = typeof Size.Type;
const ColorScheme = Schema.Literals(["light", "dark"]);

export const HtmlBlockProps = Schema.Struct({
  html: Schema.String,
  title: Schema.optional(Schema.String),
  caption: Schema.optional(Schema.String),
  height: Schema.optional(Schema.Number),
  allowScripts: Schema.optional(Schema.Boolean),
  /**
   * The page's color scheme at first render, so the frame loads its document
   * once. Static pages leave it out (light). WatchHtmlFrame follows later
   * changes of the page root.
   */
  colorScheme: Schema.optional(ColorScheme),
});
export type HtmlBlockProps = typeof HtmlBlockProps.Type;

/**
 * Where the viewer is. `capturing` is still inline: its mount records the
 * inline box and scroll position before the dialog leaves the flow. `open`
 * and `closing` are expanded; `closing` runs the motion back to the slot.
 */
const Viewer = Schema.Literals(["inline", "capturing", "open", "closing"]);

const HtmlBlockModel = Schema.Struct({
  viewer: Viewer,
  /** The Expand button shows once the block is live: a static page never gets one. */
  ready: Schema.Boolean,
  /** The slot's width, 0 until measured. */
  width: Schema.Number,
  windowHeight: Schema.Number,
  scrollbarWidth: Schema.Number,
  /** The expanded viewer's scroll area. */
  area: Size,
  /** The artifact's size as the frame reported it, for the document it was measured with. */
  measured: Schema.NullOr(Schema.Struct({ width: Schema.Number, height: Schema.Number, source: Schema.String })),
  zoom: Schema.NullOr(Schema.Number),
  colorScheme: ColorScheme,
  /** The inline box's height before Expand: the slot keeps it while the dialog is out of the flow. */
  slotHeight: Schema.NullOr(Schema.Number),
  /**
   * The inline area's scroll position from before Expand: a pending restore.
   * It holds through the reflow the close triggers (the body scroll unlock
   * can change the column width and force a remeasure), then clears after
   * RESTORE_WINDOW_MS, on an inline scroll input, or on the next Expand.
   */
  pendingScroll: Schema.NullOr(Schema.Number),
});
type HtmlBlockModel = typeof HtmlBlockModel.Type;

const HtmlBlockMessage = UiSchema.TaggedEnum({
  MeasuredSlot: { width: Schema.Number, windowHeight: Schema.Number, scrollbarWidth: Schema.Number },
  ReportedFrameSize: { width: Schema.Number, height: Schema.Number },
  ChangedColorScheme: { colorScheme: ColorScheme },
  ClickedExpand: {},
  CapturedOrigin: { height: Schema.NullOr(Schema.Number), scrollTop: Schema.NullOr(Schema.Number) },
  MeasuredArea: { width: Schema.Number, height: Schema.Number },
  ClickedFit: {},
  ClickedFullSize: {},
  ClickedZoomOut: {},
  ClickedZoomIn: {},
  RequestedClose: {},
  FinishedClose: {},
  StartedAreaScroll: {},
  EndedRestoreWindow: {},
});
type HtmlBlockMessage = typeof HtmlBlockMessage.Type;
const Msg = HtmlBlockMessage;

const expandedIn = (viewer: HtmlBlockModel["viewer"]) => viewer === "open" || viewer === "closing";

const settingsOf = (props: HtmlBlockProps) => ({
  allowScripts: props.allowScripts === true,
  initialHeight: Math.min(2000, Math.max(120, props.height ?? 400)),
});

/** The sizes the view draws and the zoom controls step from. */
const layoutOf = (model: HtmlBlockModel, props: HtmlBlockProps) => {
  const { allowScripts, initialHeight } = settingsOf(props);
  const srcDoc = embedDocumentOf(props.html, allowScripts, model.colorScheme);
  const measured = model.measured !== null && model.measured.source === srcDoc ? model.measured : null;
  const expanded = expandedIn(model.viewer);
  const { width } = model;
  const naturalWidth = Math.max(1, width, measured?.width ?? 0);
  const naturalHeight = measured?.height ?? initialHeight;
  // Inline, the artifact fits the column width only, so its text stays
  // readable; the area stops at min(600px, 70vh) and scrolls inside.
  const inline = width ? inlineHtmlLayout(naturalWidth, naturalHeight, width, model.windowHeight, model.scrollbarWidth) : null;
  const inlineScale = inline?.scale ?? 1;
  const scale = expanded
    ? model.zoom ?? fitHtmlScale(naturalWidth, naturalHeight, model.area.width || naturalWidth, model.area.height || naturalHeight)
    : inlineScale;
  const previewHeight = inline?.areaHeight ?? initialHeight;
  return {
    srcDoc,
    measured,
    expanded,
    naturalWidth,
    naturalHeight,
    inline,
    scale,
    previewHeight,
    inlineScrollRoom: naturalHeight * inlineScale - previewHeight,
  };
};

// ---------------------------------------------------------------------------
// Mounts
// ---------------------------------------------------------------------------

/**
 * The block's window listeners: the size and Escape messages of ITS frame
 * (an opaque sandbox, so the origin is "null"), and the page's color scheme.
 */
const WatchHtmlFrame = Mount.makeStream(
  "WatchHtmlFrame",
  {},
  (figure: HTMLElement) =>
    Stream.callback<HtmlBlockMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const receive = (event: MessageEvent) => {
            const frame = figure.querySelector<HTMLIFrameElement>("iframe[data-docs-html-frame]");
            if (event.source !== frame?.contentWindow || event.origin !== "null") return;
            const data = event.data;
            if (data?.type === "docs-html-escape") {
              Queue.offerUnsafe(queue, Msg.RequestedClose());
              return;
            }
            if (
              data?.type !== "docs-html-size" || !Number.isFinite(data.width) || !Number.isFinite(data.height) ||
              data.width <= 0 || data.height <= 0 || data.width > 100000 || data.height > 100000
            ) return;
            Queue.offerUnsafe(queue, Msg.ReportedFrameSize({ width: data.width, height: data.height }));
          };
          // The page's scheme: dark under the workbench's `.dark` root (or data-theme="dark"), light otherwise.
          const root = document.documentElement;
          const scheme = () =>
            Queue.offerUnsafe(queue, Msg.ChangedColorScheme({
              colorScheme: root.classList.contains("dark") || root.dataset["theme"] === "dark" ? "dark" : "light",
            }));
          const observer = new MutationObserver(scheme);
          observer.observe(root, { attributes: true, attributeFilter: ["class", "data-theme"] });
          scheme();
          window.addEventListener("message", receive);
          return () => {
            observer.disconnect();
            window.removeEventListener("message", receive);
          };
        }),
        (stop) => Effect.sync(stop),
      )
    ),
);

/**
 * The slot is the in-flow box the inline iframe occupies (inside the panel's
 * border and body padding); it keeps its place while expanded. Reports its
 * width and the window height on every resize.
 */
const MeasureHtmlSlot = Mount.makeStream(
  "MeasureHtmlSlot",
  {},
  (slot: HTMLElement) =>
    Stream.callback<HtmlBlockMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const scrollbarWidth = measureScrollbarWidth();
          const update = () =>
            Queue.offerUnsafe(queue, Msg.MeasuredSlot({
              // The host may scale the whole slide. Size the frame before that transform.
              width: slot.clientWidth,
              windowHeight: window.innerHeight,
              scrollbarWidth,
            }));
          const observer = new ResizeObserver(update);
          observer.observe(slot);
          window.addEventListener("resize", update);
          update();
          return () => {
            observer.disconnect();
            window.removeEventListener("resize", update);
          };
        }),
        (stop) => Effect.sync(stop),
      )
    ),
);

/** Asks the frame to measure again: on each new width or document, and on each load (including one before the mount). */
const RequestHtmlMeasure = Mount.makeStream(
  "RequestHtmlMeasure",
  { args: { width: Schema.Number, srcDoc: Schema.String } },
  (frame: HTMLIFrameElement, _args, changes) =>
    Stream.callback<never>(Effect.fnUntraced(function*() {
      const request = () => frame.contentWindow?.postMessage({ type: "docs-html-measure" }, "*");
      yield* Effect.acquireRelease(
        Effect.sync(() => frame.addEventListener("load", request)),
        () => Effect.sync(() => frame.removeEventListener("load", request)),
      );
      yield* Stream.runForEach(changes, () => Effect.sync(request)).pipe(Effect.forkScoped);
    })),
);

/**
 * The expanded viewer. This dialog and iframe never move or remount:
 * expanding fixes the existing element over the host's viewer area,
 * preserving the artifact's DOM and script state. `capturing` records the
 * inline box; `open` shows the dialog, locks the page scroll and measures the
 * area; `closing` shrinks it back onto the slot; `inline` closes it and
 * returns focus to Expand.
 */
const RunHtmlViewer = Mount.makeStream(
  "RunHtmlViewer",
  { args: { viewer: Viewer } },
  (dialog: HTMLDialogElement, _args, changes) =>
    Stream.callback<HtmlBlockMessage>(Effect.fnUntraced(function*(queue) {
      const motion = makeViewerMotion();
      const area = () => dialog.querySelector<HTMLElement>("[data-docs-html-area]");
      let shown: { readonly previousOverflow: string; readonly observer: ResizeObserver } | null = null;
      const collapse = () => {
        motion.cancel();
        if (shown === null) return;
        shown.observer.disconnect();
        dialog.close();
        document.body.style.overflow = shown.previousOverflow;
        shown = null;
        dialog.closest("figure")?.querySelector<HTMLElement>(`button[aria-label="${EXPAND_LABEL}"]`)?.focus();
      };
      yield* Effect.addFinalizer(() => Effect.sync(collapse));
      yield* Stream.runForEach(changes, ({ viewer }) =>
        Effect.sync(() => {
          if (viewer === "capturing") {
            const scrollTop = area()?.scrollTop ?? null;
            motion.captureOrigin(dialog);
            Queue.offerUnsafe(queue, Msg.CapturedOrigin({ height: motion.origin()?.height ?? null, scrollTop }));
          } else if (viewer === "open" && shown === null) {
            const previousOverflow = document.body.style.overflow;
            dialog.show();
            document.body.style.overflow = "hidden";
            const measureArea = () => {
              const box = area();
              if (box) Queue.offerUnsafe(queue, Msg.MeasuredArea({ width: box.clientWidth, height: box.clientHeight }));
            };
            const observer = new ResizeObserver(measureArea);
            const box = area();
            if (box) observer.observe(box);
            measureArea();
            shown = { previousOverflow, observer };
            motion.animateOpen(dialog);
          } else if (viewer === "closing") {
            motion.animateClose(dialog, dialog.parentElement, () => Queue.offerUnsafe(queue, Msg.FinishedClose()));
          } else if (viewer === "inline") {
            collapse();
          }
        })).pipe(Effect.forkScoped);
    })),
);

/**
 * The inline scroll area. Back inline, it returns to where the reader had
 * scrolled, once a measured layout is tall enough to hold that position
 * (`restoreTo`). A scroll the reader starts inline (wheel, touch, press, key)
 * ends the pending restore.
 */
const TrackHtmlArea = Mount.makeStream(
  "TrackHtmlArea",
  { args: { restoreTo: Schema.NullOr(Schema.Number), measured: Schema.NullOr(Size), expanded: Schema.Boolean } },
  (area: HTMLElement, _args, changes) =>
    Stream.callback<HtmlBlockMessage>(Effect.fnUntraced(function*(queue) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const started = () => Queue.offerUnsafe(queue, Msg.StartedAreaScroll());
          const events = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
          for (const event of events) area.addEventListener(event, started, { passive: true });
          return () => {
            for (const event of events) area.removeEventListener(event, started);
          };
        }),
        (stop) => Effect.sync(stop),
      );
      yield* Stream.runForEach(changes, ({ restoreTo }) =>
        Effect.sync(() => {
          if (restoreTo !== null) area.scrollTop = restoreTo;
        })).pipe(Effect.forkScoped);
    })),
);

/** The close reflow settles within the close motion plus a remeasure; after that, a scroll with no input on the area must not snap back. */
const restoreWindow = Subscription.make(
  "restoreWindow",
  Stream.fromEffect(Effect.sleep(RESTORE_WINDOW_MS)).pipe(Stream.as(Msg.EndedRestoreWindow())),
);

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

const zoomed = (model: HtmlBlockModel, props: HtmlBlockProps, step: (scale: number) => number): HtmlBlockModel => ({
  ...model,
  zoom: step(layoutOf(model, props).scale),
});

export const HtmlBlock = Html.component({
  name: "HtmlBlock",
  props: HtmlBlockProps,
  model: HtmlBlockModel,
  message: HtmlBlockMessage,
}).make({
  init: ($) => ({
    viewer: "inline",
    ready: false,
    width: 0,
    windowHeight: 800,
    scrollbarWidth: 0,
    area: { width: 0, height: 0 },
    measured: null,
    zoom: null,
    colorScheme: $.props.colorScheme ?? "light",
    slotHeight: null,
    pendingScroll: null,
  }),
  update: {
    MeasuredSlot: ($, { width, windowHeight, scrollbarWidth }) =>
      $.evolve({
        ready: true,
        scrollbarWidth,
        windowHeight,
        width,
        measured: (measured) => (width === $.model.width ? measured : null),
      }),
    ReportedFrameSize: ($, { width, height }) => {
      const source = layoutOf($.model, $.props).srcDoc;
      const current = $.model.measured;
      return current !== null && current.source === source && current.width === width && current.height === height
        ? $.model
        : $.evolve({ measured: { width, height, source } });
    },
    ChangedColorScheme: ($, { colorScheme }) => (colorScheme === $.model.colorScheme ? $.model : $.evolve({ colorScheme })),
    ClickedExpand: ($) => ($.model.viewer === "inline" ? $.evolve({ viewer: "capturing" }) : $.model),
    CapturedOrigin: ($, { height, scrollTop }) =>
      $.model.viewer === "capturing" ? $.evolve({ viewer: "open", slotHeight: height, pendingScroll: scrollTop }) : $.model,
    MeasuredArea: ($, area) => $.evolve({ area }),
    ClickedFit: ($) => $.evolve({ zoom: null }),
    ClickedFullSize: ($) => $.evolve({ zoom: 1 }),
    ClickedZoomOut: ($) => $.set(zoomed($.model, $.props, (scale) => Math.max(0.05, scale / 1.25))),
    ClickedZoomIn: ($) => $.set(zoomed($.model, $.props, (scale) => Math.min(4, scale * 1.25))),
    RequestedClose: ($) => ($.model.viewer === "open" ? $.evolve({ viewer: "closing" }) : $.model),
    FinishedClose: ($) => $.evolve({ viewer: "inline", slotHeight: null }),
    StartedAreaScroll: ($) => (expandedIn($.model.viewer) || $.model.pendingScroll === null ? $.model : $.evolve({ pendingScroll: null })),
    EndedRestoreWindow: ($) => $.evolve({ pendingScroll: null }),
  },
  subscriptions: ({ model }) => [
    // A non-modal dialog gets no Escape cancel, so the viewer closes on Escape from anywhere on the page.
    expandedIn(model.viewer)
      ? HtmlSubscription.onDocument("keydown", (key) => (key.key === "Escape" ? Msg.RequestedClose() : undefined), {
        preventDefault: true,
      })
      : null,
    !expandedIn(model.viewer) && model.viewer !== "capturing" && model.pendingScroll !== null ? restoreWindow : null,
  ],
  view: (h, model) => {
    const accessibleName = h.props.title?.trim() || drawingName(h.props.html) || "HTML content";
    const layout = layoutOf(model, h.props);
    const { expanded, naturalWidth, naturalHeight, inline, scale, previewHeight } = layout;
    const { width } = model;
    const restoreTo = !expanded && model.pendingScroll !== null && layout.measured !== null &&
        layout.inlineScrollRoom >= model.pendingScroll
      ? model.pendingScroll
      : null;
    const figure = h.figure.class("docs-html-block min-w-0").onMount(WatchHtmlFrame()).children(
      // Static pages never hydrate. In a live block the button keeps its own
      // margin even while expanded so the measured slot never changes width.
      model.ready
        ? h.button.key("expand")
          .attrs({ type: "button", class: "docs-html-expand", "aria-label": EXPAND_LABEL })
          .style({ visibility: expanded ? "hidden" : undefined })
          .on("click", Msg.ClickedExpand())
          .children(Maximize2Icon(h))
        : null,
      // Only saved text belongs on the page. The inferred frame name is for accessibility.
      h.props.title?.trim() ? h.div.key("title").class("docs-media-heading").children(h.props.title) : null,
      h.div.key("panel").class(HTML_PANEL_CLASSES).children(
        h.div
          .style({ minWidth: "0", height: expanded ? `${model.slotHeight ?? previewHeight}px` : undefined })
          .onMount(MeasureHtmlSlot())
          .children(
            h.dialog
              .attrs({ role: expanded ? "dialog" : "group", "aria-label": accessibleName, "data-docs-viewer": expanded ? "" : undefined })
              .style({
                display: "flex",
                flexDirection: "column",
                position: expanded ? "fixed" : "relative",
                inset: expanded ? "var(--docs-viewer-inset, 0)" : "auto",
                zIndex: expanded ? "100" : undefined,
                width: expanded ? "auto" : "100%",
                height: "auto",
                maxWidth: "none",
                maxHeight: "none",
                margin: "0",
                padding: "0",
                border: "0",
                transformOrigin: "top left",
                color: "inherit",
                background: expanded ? "var(--docs-page, #fdfdfd)" : "transparent",
                overflow: "hidden",
              })
              .onMount(RunHtmlViewer({ viewer: model.viewer }))
              .children(
                expanded
                  ? h.div.key("viewer-head").class(`${MEDIA_HEAD_CLASSES} ${MEDIA_HEAD_TEXT} shrink-0 justify-end flex-wrap gap-y-2 py-2`).children(
                    h.button.attrs({ type: "button", class: HTML_BUTTON_CLASSES }).on("click", Msg.ClickedFit()).children("Fit"),
                    h.button.attrs({ type: "button", class: HTML_BUTTON_CLASSES }).on("click", Msg.ClickedFullSize()).children("100%"),
                    h.button
                      .attrs({ type: "button", class: HTML_BUTTON_CLASSES, "aria-label": "Zoom out" })
                      .on("click", Msg.ClickedZoomOut())
                      .children("−"),
                    h.output
                      .attrs({
                        "aria-label": "Zoom level",
                        class: "min-w-12 text-center font-mono text-[length:var(--ds-font-size-ui-xs)] font-[var(--ds-font-weight-regular)] text-[color:var(--docs-muted,#666562)]",
                      })
                      .children(`${Math.round(scale * 100)}%`),
                    h.button
                      .attrs({ type: "button", class: HTML_BUTTON_CLASSES, "aria-label": "Zoom in" })
                      .on("click", Msg.ClickedZoomIn())
                      .children("+"),
                    h.button
                      .attrs({ type: "button", class: HTML_BUTTON_CLASSES, "aria-label": "Close HTML viewer" })
                      .on("click", Msg.RequestedClose())
                      .children(XIcon(h, { size: 12, "stroke-width": 2, "aria-hidden": "true" }), "Close"),
                  )
                  : null,
                // Keyed, so the area and its iframe keep their nodes when the viewer head comes and goes.
                h.div
                  .key("area")
                  .attr("data-docs-html-area", "")
                  .style({
                    minHeight: "0",
                    flex: expanded ? "1" : undefined,
                    overflowX: expanded ? "auto" : "hidden",
                    overflowY: expanded || inline?.scrolls ? "auto" : "hidden",
                    height: expanded ? undefined : `${previewHeight}px`,
                  })
                  .onMount(TrackHtmlArea({
                    restoreTo,
                    measured: layout.measured && { width: layout.measured.width, height: layout.measured.height },
                    expanded,
                  }))
                  .children(
                    h.div
                      .style({
                        position: "relative",
                        width: width ? `${naturalWidth * scale}px` : "100%",
                        height: `${naturalHeight * scale}px`,
                        margin: "0 auto",
                        overflow: "hidden",
                      })
                      .children(
                        h.iframe
                          .attrs({
                            "data-visual-surface": "",
                            title: accessibleName,
                            srcdoc: layout.srcDoc,
                            "data-docs-html-frame": "",
                            class: HTML_FRAME_CLASSES,
                            sandbox: "allow-scripts",
                            referrerpolicy: "no-referrer",
                            loading: "lazy",
                            scrolling: model.ready && layout.measured ? "no" : "auto",
                          })
                          .style({
                            colorScheme: model.colorScheme,
                            width: width ? `${naturalWidth}px` : "100%",
                            height: `${naturalHeight}px`,
                            maxWidth: "none",
                            transform: `scale(${scale})`,
                            transformOrigin: "top left",
                          })
                          .onMount(RequestHtmlMeasure({ width, srcDoc: layout.srcDoc })),
                      ),
                  ),
              ),
          ),
      ),
      h.props.caption?.trim() ? h.figcaption.key("caption").children(h.props.caption) : null,
    );
    // Hosts scale the full block. Keep both control margins inside that boundary.
    return h.div.attrs({ class: "not-prose my-6 min-w-0", "data-docs-block-type": "html" }).children(figure);
  },
});

export const htmlDescriptor: DocBlockDescriptor = {
  type: "html", targetKind: "html", label: "HTML",
  agentDescription: "Self-contained HTML/CSS artifact. Props: html (max 1 MiB), height? (120–2000px; default 400), allowScripts? (default false). The inline preview fits the document width (never scaling up), stops at a 600px/70vh height, and scrolls inside when the content is taller. Expand opens it full screen, with Fit, 100% (full size) and zoom controls, without resetting state. Height is the initial layout height and no-JavaScript fallback. The frame follows the page's light or dark color-scheme on a transparent background; the host adds no caption and no padding inside the artifact. Put any visible captions inside html. Inline CSS and data: media work offline. Explicit scripts run only inside an opaque-origin sandbox; fetch, external subresources, nested frames, forms, popups, and parent access are blocked. No external or relative assets. Use code for displayed source examples. Insert/update through typed block operations.",
  patchOps: STRUCTURAL_OPS, layout: WIDE_LEFT_BLOCK_LAYOUT,
  render: (h, block, ctx) =>
    h.div.key(block.id).attrs(blockAttrs(block)).children(
      HtmlBlock(h, {
        key: block.id,
        props: {
          html: stringProp(block, "html") ?? "",
          title: stringProp(block, "title"),
          caption: stringProp(block, "caption"),
          height: typeof block.props["height"] === "number" ? block.props["height"] : undefined,
          allowScripts: block.props["allowScripts"] === true,
          colorScheme: ctx.colorScheme,
        },
      }),
      ctx.renderChildren(h, block),
    ),
};
