import { Component, Mount } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { validateInteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { validateSequenceDocument, type SequenceDocument } from "@codecaine-ai/sequence/schema";
import {
  DOC_SURFACE_TYPOGRAPHY_CLASSES,
  DocBlockRenderer,
  DocBlockRendererProps,
  type DocBlockRendererHost,
} from "@codecaine-ai/docs-viewer/doc-block-renderer";
import { staticRendererHost } from "../../../packages/docs-workbench/web/src/_components/DocPage/renderer-hosts";
import { StandaloneCanvasEmbed } from "../../../packages/docs-workbench/web/src/shared/_components/CanvasEmbed";
import { StandaloneSequenceEmbed } from "../../../packages/docs-workbench/web/src/shared/_components/SequenceEmbed";
import { loadDocsFonts } from "../../../packages/docs-workbench/web/src/shared/docs-fonts";
import "./reader.css";

const Page = Schema.Struct({
  doc: DocBlockRendererProps.fields.document,
  assets: Schema.Record(Schema.String, Schema.Unknown),
});

// Keep the opaque src as the lookup key. Passing src to either Workbench embed
// would also start its server load, even with initialDocument supplied.
function readerHost(assets: typeof Page.Type.assets): DocBlockRendererHost {
  return {
    ...staticRendererHost(""),
    resolveAssetSrc(src) {
      const asset = assets[src];
      return typeof asset === "string" && asset.startsWith("data:") ? asset : "data:,";
    },
    renderCanvas(h, { id, src, title, view }) {
      const result = validateInteractiveCanvasDocument(src && assets[src]);
      if (!result.ok) return h.p.attr("role", "alert").children("Canvas unavailable.");
      return StandaloneCanvasEmbed(h, {
        key: `canvas:${id}`,
        props: { id, title, view, initialDocument: result.document },
      });
    },
    renderSequence(h, { id, src, title }) {
      const diagram = src && assets[src];
      if (!validateSequenceDocument(diagram).ok) return h.p.attr("role", "alert").children("Sequence unavailable.");
      return StandaloneSequenceEmbed(h, {
        key: `sequence:${id}`,
        props: { id, title, initialDocument: diagram as SequenceDocument },
      });
    },
  };
}

// The corpus strips destinations from HTML frames. In the document itself,
// remove href so keyboard, middle-click and context menus cannot follow links.
const PrepareReader = Mount.make("PrepareReader", {}, (article: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      void loadDocsFonts();
      const disableLinks = () => {
        for (const link of article.querySelectorAll("a[href]")) {
          link.removeAttribute("href");
          link.removeAttribute("target");
          if (link.hasAttribute("data-video-link-card")) link.setAttribute("inert", "");
        }
      };
      disableLinks();
      const observer = new MutationObserver(disableLinks);
      observer.observe(article, { subtree: true, childList: true, attributeFilter: ["href"] });
      return observer;
    }),
    observer => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.as(Component.noop)),
);

const Reader = Html.component({
  name: "Reader",
  props: Schema.Struct({ page: Page }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: $ => $.model,
  view: h => {
    const { doc, assets } = h.props.page;
    return h.article.class("arena-reader").onMount(PrepareReader()).children(
      doc.title ? h.h1.class("docs-page-title").children(doc.title) : null,
      h.div.class(DOC_SURFACE_TYPOGRAPHY_CLASSES).children(
        DocBlockRenderer(h, { key: doc.id, props: { document: doc, host: readerHost(assets) } }),
      ),
    );
  },
});

export default Reader;
