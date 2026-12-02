/**
 * Notion-style side peek: a right-docked push drawer previewing a referenced
 * doc read-only. Place it as a FLEX SIBLING of the main content column — it
 * is always mounted at `w-0` and animates its width open (same push-drawer
 * idiom as the workbench annotate pane: the content column reflows beside
 * it, never underneath it). Open width is host-tunable via the
 * `--docs-peek-width` CSS variable.
 *
 * The panel is fully self-managing: it listens on `document` for
 * `DOC_REFERENCE_NAVIGATE_EVENT` (peek intent opens/replaces, navigate
 * intent — and peeks in hosts with no loader — becomes `RequestedNavigate`),
 * closes on Escape and on `DOC_PEEK_CLOSE_EVENT`, and loads content through
 * the `loadPeek` prop or the host's DocsClient (the `DocsBackend` service,
 * which the `LoadPeek` Command captures). A load that fails or returns null
 * closes the panel and hands the ref to `RequestedNavigate`. The host only
 * supplies identity (`projectId`), and optional loading, Escape ownership
 * and asset resolution, and maps the events in `onEmit`.
 *
 * Every state change goes through the pure reducer in peek-state.ts.
 */

import { Command, Component, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { collapseLegacyOverviewPath, SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import { validateDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Effect, Layer, Schema } from "effect";
import { DocsBackend } from "../client";
import { ExternalLinkIcon, XIcon } from "../effect-ui/icons";
import { DocBlockRenderer, type DocBlockRendererHost } from "../render/DocBlockRenderer";
import { DOC_SURFACE_TYPOGRAPHY_CLASSES } from "../render/block-classes";
import { resolveBundleAssetSrc } from "../render/bundle-src";
import { docPageTitle } from "../render/doc-title";
import { PageTransition } from "../transitions/PageTransition";
import { cn } from "../ui/cn";
import {
  CLOSED_PEEK_STATE,
  DOC_PEEK_CLOSE_EVENT,
  DOC_REFERENCE_NAVIGATE_EVENT,
  docPeekReducer,
  type DocBundle,
  type DocPeekState,
  type DocReferenceNavigateDetail,
} from "./peek-state";

/** A host loader for a peeked ref: the doc bundle, or null when there is none. */
export type DocPeekLoader = (ref: SpectreRef) => Promise<DocBundle | null>;

const DocPeekLoaderData = Schema.declare((value: unknown): value is DocPeekLoader => typeof value === "function");
const AssetResolverData = Schema.declare((value: unknown): value is (src: string) => string => typeof value === "function");

/** The embed renderers the peeked page draws with: the read renderer's host, without its asset resolver. */
export type DocPeekEmbeds = Pick<DocBlockRendererHost, "renderCanvas" | "renderSequence" | "appEmbeds">;
const DocPeekEmbedsData = Schema.declare((value: unknown): value is DocPeekEmbeds => typeof value === "object" && value !== null);

/**
 * The panel's props. `loadPeek` and `resolveAssetSrc` are functions: keep
 * each one's identity stable while it does not change.
 */
export const DocPeekPanelProps = Schema.Struct({
  projectId: Schema.String,
  /**
   * Loads a peeked ref instead of `DocsClient.getDocBundle`, with the ref as
   * the chip sent it, so a host can peek refs outside `projectId`. Null or a
   * rejection closes the panel and emits `RequestedNavigate` with the ref.
   */
  loadPeek: Schema.optionalKey(DocPeekLoaderData),
  /**
   * The host handles Escape. The panel then listens for no Escape, and the
   * host closes it by dispatching `DOC_PEEK_CLOSE_EVENT` on `document`.
   */
  hostOwnsEscape: Schema.optionalKey(Schema.Boolean),
  /**
   * Host asset resolver for `image`/`video` block srcs — a plain
   * `(src) => string` with no bundle awareness required: the panel
   * canonicalizes the peeked doc's bundle-relative `./assets/...` srcs to
   * docs-root-relative form before calling it.
   */
  resolveAssetSrc: Schema.optionalKey(AssetResolverData),
  /**
   * Canvas, sequence and app-embed renderers for the peeked page (what a
   * React host gave through `DocsClientProvider`'s `canvasEmbed` and
   * `sequenceEmbed`). Omit them and those blocks show the neutral
   * "embed unavailable" card. An object: keep its identity stable.
   */
  embeds: Schema.optionalKey(DocPeekEmbedsData),
  /**
   * "drawer" (default): a framed right drawer with a header bar for Close
   * and Open in full. "page": a second page column with no frame and no
   * header bar. A pinned row holds Open in full and Close at its top right
   * (data-doc-peek-controls), and below it the doc scrolls on its own, title
   * first with no top padding. The host gives the column its surface, place
   * and edge.
   */
  layout: Schema.optionalKey(Schema.Literals(["drawer", "page"])),
});
export type DocPeekPanelProps = typeof DocPeekPanelProps.Type;

/**
 * `RequestedNavigate`: full navigation to a ref (navigate intent, a peek with
 * no loader or a failed load, "Open in full"). `Opened` and `Closed` report
 * visibility, so a host can hide competing docked UI. `Closed` is also
 * emitted once on mount.
 */
export const DocPeekPanelEvents = UiSchema.TaggedEnum({
  RequestedNavigate: { ref: SpectreRef },
  Opened: {},
  Closed: {},
});
export type DocPeekPanelEvents = typeof DocPeekPanelEvents.Type;

const DocDocumentData = Schema.declare((value: unknown): value is DocDocument =>
  typeof value === "object" && value !== null && typeof (value as DocDocument).root === "string"
);

// The reducer's state. It holds the loaded document by reference.
const DocPeekStateData = Schema.declare((value: unknown): value is DocPeekState =>
  typeof value === "object" && value !== null && typeof (value as DocPeekState).open === "boolean"
);

const DocPeekPanelModel = Schema.Struct({
  peek: DocPeekStateData,
  /** The request ID of the latest open. */
  lastRequestId: Schema.Number,
  /** Whether the host's DocsClient can load a bundle, once `CheckPeekLoader` has answered. */
  clientLoader: Schema.Literals(["unknown", "available", "missing"]),
});

export const DocPeekPanelMessage = UiSchema.TaggedEnum({
  ReceivedPeekRequest: { ref: SpectreRef },
  ReceivedNavigateRequest: { ref: SpectreRef },
  ReceivedCloseRequest: {},
  PressedEscape: {},
  ClickedClose: {},
  ClickedOpenInFull: {},
  CompletedCheckPeekLoader: { available: Schema.Boolean },
  SucceededLoadPeek: {
    requestId: Schema.Number,
    document: DocDocumentData,
    documentPath: Schema.optionalKey(Schema.String),
  },
  /** "missing": no loader, a null bundle or a rejection. "invalid": the bundle failed validation. */
  FailedLoadPeek: { requestId: Schema.Number, reason: Schema.Literals(["missing", "invalid"]) },
});
export type DocPeekPanelMessage = typeof DocPeekPanelMessage.Type;

/** Answers whether the host's DocsClient can load a doc bundle. */
export class CheckPeekLoader extends Command.Service<CheckPeekLoader>()("docs-viewer/CheckPeekLoader", {
  args: {},
  success: DocPeekPanelMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* DocsBackend;
      const available = typeof client?.getDocBundle === "function";
      return () => Effect.succeed(DocPeekPanelMessage.CompletedCheckPeekLoader({ available }));
    }),
  );
}

/**
 * Loads a peeked ref through the host's `loadPeek`, or else the DocsClient's
 * `getDocBundle`, and validates the doc. A new peek interrupts the earlier
 * load.
 */
export class LoadPeek extends Command.Service<LoadPeek>()("docs-viewer/LoadPeek", {
  args: {
    ref: SpectreRef,
    requestId: Schema.Number,
    projectId: Schema.String,
    loadPeek: Schema.optionalKey(DocPeekLoaderData),
  },
  success: DocPeekPanelMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* DocsBackend;
      return ({ ref, requestId, projectId, loadPeek }) => {
        const missing = DocPeekPanelMessage.FailedLoadPeek({ requestId, reason: "missing" });
        const getDocBundle = client?.getDocBundle?.bind(client);
        const load: DocPeekLoader | undefined = loadPeek
          ?? (getDocBundle && ((peeked) => getDocBundle(projectId, collapseLegacyOverviewPath(peeked.path))));
        // A failed or missing load hands the ref to full navigation, which can
        // still resolve it (or show the host's own not-found page).
        if (!load) return Effect.succeed(missing);
        return Effect.tryPromise(() => load(ref)).pipe(
          Effect.match({
            onFailure: () => missing,
            onSuccess: (result) => {
              if (!result) return missing;
              const validation = validateDocDocument(result.doc);
              if (!validation.ok) return DocPeekPanelMessage.FailedLoadPeek({ requestId, reason: "invalid" });
              return DocPeekPanelMessage.SucceededLoadPeek({
                requestId,
                document: validation.document,
                ...(result.documentPath !== undefined ? { documentPath: result.documentPath } : {}),
              });
            },
          }),
        );
      };
    }),
  );
}

const OPEN_WIDTH_CLASS = "w-[var(--docs-peek-width,min(48rem,45vw))]";
const BUTTON_CLASS = "shrink-0 rounded-[var(--radius)] p-1 text-muted-foreground hover:bg-muted hover:text-foreground";

// Hosts pass a PLAIN resolver with no bundle context (the block registry
// calls it with the raw block src), so a peeked doc's bundle-relative
// `./assets/...` srcs would reach the host uncanonicalized and 404. Wrap the
// resolver to canonicalize against the peeked ref's bundle path first;
// docs-root-relative srcs pass through `resolveBundleAssetSrc` unchanged. The
// host's embed renderers join it. The renderer compares `host` by identity,
// so one resolver, embeds object and path keep one host.
const NO_EMBEDS: DocPeekEmbeds = {};
const peekHosts = new WeakMap<DocPeekEmbeds, WeakMap<object, { path: string; host: DocBlockRendererHost }>>();
const NO_RESOLVER = {};
const peekHost = (
  resolve: ((src: string) => string) | undefined,
  embeds: DocPeekEmbeds | undefined,
  path: string,
): DocBlockRendererHost | undefined => {
  if (resolve === undefined && embeds === undefined) return undefined;
  const byEmbeds = embeds ?? NO_EMBEDS;
  let byResolver = peekHosts.get(byEmbeds);
  if (byResolver === undefined) peekHosts.set(byEmbeds, byResolver = new WeakMap());
  const cached = byResolver.get(resolve ?? NO_RESOLVER);
  if (cached?.path === path) return cached.host;
  const host: DocBlockRendererHost = {
    ...byEmbeds,
    ...(resolve ? { resolveAssetSrc: (src: string) => resolve(resolveBundleAssetSrc(path, src)) } : {}),
  };
  byResolver.set(resolve ?? NO_RESOLVER, { path, host });
  return host;
};

const DocPeekPanelDef = Html.component({
  name: "DocPeekPanel",
  props: DocPeekPanelProps,
  model: DocPeekPanelModel,
  message: DocPeekPanelMessage,
  events: DocPeekPanelEvents,
});

/**
 * The side peek as an Effect UI component, without its Layers: it requires
 * the `LoadPeek` and `CheckPeekLoader` Commands. A test provides fakes.
 */
export const DocPeekPanelNoDeps = DocPeekPanelDef.make({
  init: ($) =>
    $.set({ peek: CLOSED_PEEK_STATE, lastRequestId: 0, clientLoader: "unknown" })
      .run(CheckPeekLoader.make())
      .emit(DocPeekPanelEvents.Closed()),
  update: ($, message) => {
    // Closing drops the load that is still running, if any.
    const close = () => ($.model.peek.open
      ? $.evolve({ peek: docPeekReducer($.model.peek, { type: "close" }) })
        .run(Command.interrupt(LoadPeek))
        .emit(DocPeekPanelEvents.Closed())
      : $.model);
    return DocPeekPanelMessage.match(message, {
      ReceivedPeekRequest: ({ ref }) => {
        // With no loader, a peek is full navigation, so reference chips keep working.
        if ($.props.loadPeek === undefined && $.model.clientLoader === "missing") {
          return $.emit(DocPeekPanelEvents.RequestedNavigate({ ref }));
        }
        const requestId = $.model.lastRequestId + 1;
        const opened = $.evolve({
          peek: docPeekReducer($.model.peek, { type: "open", ref, requestId }),
          lastRequestId: requestId,
        }).run(LoadPeek.make({
          ref,
          requestId,
          projectId: $.props.projectId,
          ...($.props.loadPeek !== undefined ? { loadPeek: $.props.loadPeek } : {}),
        }));
        return $.model.peek.open ? opened : opened.emit(DocPeekPanelEvents.Opened());
      },
      ReceivedNavigateRequest: ({ ref }) => $.emit(DocPeekPanelEvents.RequestedNavigate({ ref })),
      ReceivedCloseRequest: close,
      PressedEscape: close,
      ClickedClose: close,
      ClickedOpenInFull: () => {
        const peek = $.model.peek;
        if (!peek.open) return $.model;
        return $.emit(DocPeekPanelEvents.RequestedNavigate({ ref: peek.ref }))
          .evolve({ peek: CLOSED_PEEK_STATE })
          .run(Command.interrupt(LoadPeek))
          .emit(DocPeekPanelEvents.Closed());
      },
      CompletedCheckPeekLoader: ({ available }) => $.evolve({ clientLoader: available ? "available" : "missing" }),
      SucceededLoadPeek: ({ requestId, document, documentPath }) =>
        $.evolve({
          peek: docPeekReducer($.model.peek, {
            type: "load-success",
            requestId,
            document,
            ...(documentPath !== undefined ? { documentPath } : {}),
          }),
        }),
      FailedLoadPeek: ({ requestId, reason }) => {
        const peek = $.model.peek;
        // A result for an earlier open, or after a close, changes nothing.
        if (!peek.open || peek.requestId !== requestId) return $.model;
        if (reason === "invalid") {
          return $.evolve({
            peek: docPeekReducer(peek, { type: "load-error", requestId, message: "Doc failed validation." }),
          });
        }
        // A reader never sees a not-found preview for a link that full navigation can still resolve.
        return $.emit(DocPeekPanelEvents.RequestedNavigate({ ref: peek.ref }))
          .evolve({ peek: CLOSED_PEEK_STATE })
          .emit(DocPeekPanelEvents.Closed());
      },
    });
  },
  subscriptions: ({ model, props }) => [
    HtmlSubscription.onCustomEvent(DOC_REFERENCE_NAVIGATE_EVENT, ({ detail }) => {
      const navigate = detail as DocReferenceNavigateDetail | null;
      if (!navigate?.ref) return undefined;
      return navigate.intent === "peek"
        ? DocPeekPanelMessage.ReceivedPeekRequest({ ref: navigate.ref })
        : DocPeekPanelMessage.ReceivedNavigateRequest({ ref: navigate.ref });
    }),
    HtmlSubscription.onCustomEvent(DOC_PEEK_CLOSE_EVENT, DocPeekPanelMessage.ReceivedCloseRequest()),
    // Escape closes, listened for only while open. A host that owns Escape
    // closes the panel with DOC_PEEK_CLOSE_EVENT instead.
    model.peek.open && !props.hostOwnsEscape &&
    HtmlSubscription.onDocument("keydown", ({ key }) => (key === "Escape" ? DocPeekPanelMessage.PressedEscape() : undefined)),
  ],
  view: (h, model) => {
    const { peek } = model;
    const layout = h.props.layout ?? "drawer";
    const page = layout === "page";
    const closeButton = h.button
      .attrs({ type: "button", "aria-label": "Close preview", title: "Close preview" })
      .class(BUTTON_CLASS)
      .on("click", DocPeekPanelMessage.ClickedClose())
      .children(XIcon(h, { "aria-hidden": "true", class: "h-4 w-4" }));
    const openButton = h.button
      .attrs({ type: "button", "aria-label": "Open in full", title: "Open in full" })
      .class(BUTTON_CLASS)
      .on("click", DocPeekPanelMessage.ClickedOpenInFull())
      .children(ExternalLinkIcon(h, { "aria-hidden": "true", class: "h-4 w-4" }));

    const aside = h.aside
      .attrs({
        "data-doc-peek-panel": peek.open ? "" : undefined,
        "data-doc-peek-layout": layout,
        "aria-label": "Doc preview",
        "aria-hidden": peek.open ? "false" : "true",
      })
      .class(cn(
        "shrink-0 overflow-hidden transition-[width] ease-[var(--ds-motion-easing-emphasized)]",
        "duration-[var(--docs-peek-duration,300ms)]",
        // A page column has no frame: the host gives it the page's surface.
        page
          ? peek.open ? OPEN_WIDTH_CLASS : "w-0"
          : cn(
              // Divider + open/close transition are theme-driven: the workbench
              // StyleRail (or any host) tunes them via the --docs-peek-* variables.
              "bg-background",
              // Style and width are arbitrary properties, as in divider.tsx: a
              // `border-l-[length:…]` utility would also set border-left-style, and the
              // style knob would then win only through Tailwind's utility order.
              "[border-left-style:var(--docs-peek-divider-style,solid)] [border-left-width:var(--docs-peek-divider-width,1px)]",
              peek.open
                ? cn(OPEN_WIDTH_CLASS, "border-l-[color:var(--docs-peek-divider-color,var(--border))]")
                : "w-0 border-l-transparent",
            ),
      ));
    if (!peek.open) return aside;

    const load = peek.load;
    const title = docPageTitle(load.status === "loaded" ? load.document.title : undefined, peek.ref.path);
    const titleHeading = h.h1.class("docs-page-title").children(title);
    const host = peekHost(h.props.resolveAssetSrc, h.props.embeds, peek.ref.path);

    return aside.children(
      h.div.class(cn("flex h-full flex-col", OPEN_WIDTH_CLASS)).children(
        // Drawer: no title text in the header, the fixed page title renders
        // in the doc column below, exactly like the main surface (icons-only
        // header). The header's vertical metrics (h-11 + border-b)
        // deliberately mirror the workbench DocPage toolbar (docs-workbench
        // web/src/pages/DocPage.tsx: `flex h-11 ... border-b px-3`) so, docked
        // as a flex sibling of the doc column, both bottom borders sit at the
        // same y. A page column has no header bar, only the pinned row of its
        // two buttons, pinned above the column's own scroll so Close and Open
        // in full stay in reach. The host sizes the row
        // (--docs-peek-controls-height) to line it up with its own top row.
        page
          ? h.div
            .attr("data-doc-peek-controls", "")
            .class("flex h-[var(--docs-peek-controls-height,2.75rem)] shrink-0 items-center justify-end gap-0.5 px-[var(--docs-peek-padding,1.5rem)]")
            .children(openButton, closeButton)
          : h.header
            .class("flex h-11 shrink-0 items-center justify-between border-b px-3")
            .children(closeButton, openButton),
        // Parity contract: same typography + vertical rhythm as the main doc
        // surface — this column + the DOC_SURFACE_TYPOGRAPHY_CLASSES wrapper
        // mirror the DocPage wrapper (docs-workbench web/src/pages/DocPage.tsx),
        // so a peeked doc reads as a secondary document beside the main one.
        // Like DocPage this is a left-anchored FULL-WIDTH page with no
        // `mx-auto max-w-…` column: width is a per-block concern
        // (render/block-layout.ts), and the panel's own width is already the
        // constraint here. Horizontal padding is the ONLY peek-specific
        // spacing: `--docs-peek-padding` replaces DocPage's
        // `--style-content-margin`. A page column starts at its title (no top
        // padding), so a host can line the title up with its own.
        h.div.class("min-h-0 flex-1 overflow-y-auto").children(
          PageTransition(h, {
            props: { pageKey: peek.ref.path, ready: load.status !== "loading" },
            slots: {
              children: [h.div
                .class(cn(
                  "w-full px-[var(--docs-peek-padding,1.5rem)] pb-[var(--style-content-bottom,1.5rem)]",
                  page ? "pt-0" : "pt-[var(--style-content-top,1.5rem)]",
                ))
                .children(
                  // Fixed page title, same furniture and derivation as the
                  // main doc surface (DocPage's h1 and docPageTitle), read-only
                  // here. The body-font-size lane wrapper gives the title the
                  // same text measure the prose gets (the measure is in `ch`).
                  // In a page column the host can give the title its own page
                  // title's type through data-doc-peek-title-row.
                  page
                    ? h.div.attr("data-doc-peek-title-row", "").class("w-full").children(titleHeading)
                    : h.div
                      .class("w-full max-w-[var(--style-content-width,60ch)] text-[length:var(--style-font-size,18px)]")
                      .children(titleHeading),
                  load.status === "loading" &&
                    h.div.class("text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground").children("Loading preview…"),
                  load.status === "error" &&
                    h.div.class("text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground").children(load.message),
                  load.status === "loaded" &&
                    h.div.class(DOC_SURFACE_TYPOGRAPHY_CLASSES).children(
                      DocBlockRenderer(h, {
                        props: {
                          document: load.document,
                          projectId: h.props.projectId,
                          documentPath: load.documentPath ?? null,
                          bundlePath: peek.ref.path,
                          ...(host ? { host } : {}),
                        },
                      }),
                    ),
                )],
            },
          }),
        ),
      ),
    );
  },
});

/**
 * The side peek, with its Commands provided. It requires `DocsBackend`
 * (`DocsBackend.layer(client)` or `DocsBackend.layerStandalone`), which a
 * host provides once near its root.
 */
export const DocPeekPanel = DocPeekPanelNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadPeek.layer, CheckPeekLoader.layer)),
);
