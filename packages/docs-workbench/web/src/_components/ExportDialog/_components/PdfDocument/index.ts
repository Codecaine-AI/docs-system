import { Html, HtmlServer } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Effect, Schema } from "effect";
import {
  DOC_SURFACE_TYPOGRAPHY_CLASSES,
  DocBlockRenderer,
  type DocBlockRendererHost,
} from "../../../../../../../docs-viewer/src/render/DocBlockRenderer";
import { PdfExportFailure } from "../../pdf-export-failure";
import { PdfDiagram } from "../PdfDiagram";

const DocDocumentData = Schema.declare(
  (value: unknown): value is DocDocument => typeof value === "object" && value !== null,
);
const PdfDocumentHost = Schema.declare(
  (value: unknown): value is DocBlockRendererHost => typeof value === "object" && value !== null,
);

export const PdfDocumentProps = Schema.Struct({
  documentModel: DocDocumentData,
  path: Schema.String,
  /** Its canvas and sequence renderers draw `PdfDiagram` holders. */
  host: PdfDocumentHost,
});
export type PdfDocumentProps = typeof PdfDocumentProps.Type;

/** One page as the PDF prints it: the doc-surface article, its title, then the read renderer. */
export const PdfDocument = Html.component({
  name: "PdfDocument",
  props: PdfDocumentProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { documentModel, path, host } = h.props;
    return h.article.class(`pdf-document ${DOC_SURFACE_TYPOGRAPHY_CLASSES}`).children(
      h.h1.children(documentModel.title || path.split("/").at(-1) || ""),
      DocBlockRenderer(h, { props: { document: documentModel, bundlePath: path, host } }),
    );
  },
});

/** The diagram renderers of a print page: every canvas and sequence embed is a `PdfDiagram` holder keyed `src:view`. */
export const pdfDocumentHost = (resolveAssetSrc: (src: string) => string): DocBlockRendererHost => ({
  renderCanvas: (h, embed) => PdfDiagram(h, { title: embed.title, diagram: `${embed.src}:${embed.view ?? ""}` }),
  renderSequence: (h, embed) => PdfDiagram(h, { title: embed.title, diagram: `${embed.src}:` }),
  resolveAssetSrc,
});

/** The page's static HTML, rendered once with no hydration state kept. Fails when a block fails to render. */
export const renderPdfDocumentHtml = (props: PdfDocumentProps): Effect.Effect<string, PdfExportFailure> =>
  HtmlServer.renderToHtml(PdfDocument, props, { budget: 0 }).pipe(
    Effect.flatMap(({ html, failures }) =>
      failures.length > 0
        ? Effect.fail(new PdfExportFailure({ message: `Cannot render page for PDF: ${props.path}`, cause: failures }))
        : Effect.succeed(html)),
  );
