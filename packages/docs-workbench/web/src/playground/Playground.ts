import { Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Schema } from "effect";
// docs-viewer exports no subpath for its Effect UI read renderer yet.
import { DOC_SURFACE_TYPOGRAPHY_CLASSES, DocBlockRenderer } from "../../../../docs-viewer/src/render/DocBlockRenderer";

/**
 * The component playground's two views (see main.ts): the shell with the
 * light and dark frames side by side, and one frame drawing a doc's blocks.
 */

export const PlaygroundShellProps = Schema.Struct({
  type: Schema.String,
  docPath: Schema.String,
  lightSrc: Schema.String,
  darkSrc: Schema.String,
});

/**
 * The harness's own bar stays dark whatever the frames show: pinned dark
 * tokens (page behind the frames and the hairline gap, body and ink text).
 */
export const PlaygroundShell = Html.component({
  name: "PlaygroundShell",
  props: PlaygroundShellProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div
      .style({
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        fontFamily: "var(--ds-font-family-sans)",
        fontSize: "var(--ds-font-size-ui-sm)",
        background: "var(--ds-dark-color-surface-page)",
      })
      .children(
        h.div
          .style({ padding: "var(--ds-space-1-5) var(--ds-space-3)", color: "var(--ds-dark-color-text-body)" })
          .children(h.b.style({ color: "var(--ds-dark-color-text-ink)" }).children(h.props.type), ` · ${h.props.docPath}`),
        h.div
          .style({ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--ds-border-width-hairline)", flex: "1" })
          .children(
            h.iframe
              .attrs({ title: "light", src: h.props.lightSrc })
              .style({ border: "0", width: "100%", height: "100%" }),
            h.iframe
              .attrs({ title: "dark", src: h.props.darkSrc })
              .style({ border: "0", width: "100%", height: "100%" }),
          ),
      ),
});

const DocDocumentData = Schema.declare((value: unknown): value is DocDocument => typeof value === "object" && value !== null);

export const PlaygroundFrameProps = Schema.Struct({
  /** The doc to draw, or null with `missing` for a path that has no doc.json. */
  document: Schema.NullOr(DocDocumentData),
  docPath: Schema.String,
  /** The content max-width: px, or "none" for full width. */
  frameMax: Schema.Union([Schema.Number, Schema.Literal("none")]),
});

export const PlaygroundFrame = Html.component({
  name: "PlaygroundFrame",
  props: PlaygroundFrameProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { document, docPath, frameMax } = h.props;
    if (!document) return h.pre.style({ padding: "var(--ds-space-6)" }).children(`No doc.json at docs/${docPath}`);
    return h.main
      .class(DOC_SURFACE_TYPOGRAPHY_CLASSES)
      .style({
        padding: "var(--ds-space-6) var(--ds-space-8)",
        maxWidth: typeof frameMax === "number" ? `${frameMax}px` : frameMax,
      })
      .children(DocBlockRenderer(h, { props: { document, documentPath: docPath, bundlePath: docPath } }));
  },
});
