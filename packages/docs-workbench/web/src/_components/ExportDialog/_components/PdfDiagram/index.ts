import type { Html } from "@effect/ui/html";

/**
 * The attribute that marks an empty `.pdf-diagram` holder with its diagram's
 * key (`src:view`). Effect UI renders no raw HTML, so the print snapshot fills
 * each holder with its scoped SVG after parsing, and drops the attribute.
 */
export const PDF_DIAGRAM_ATTRIBUTE = "data-pdf-diagram";

export type PdfDiagramProps = { readonly title: string | undefined; readonly diagram: string };

/** A print diagram: `<figure>[<figcaption>]<div class="pdf-diagram">` with the SVG filled in later. */
export const PdfDiagram = <M,>(h: Html.H<M>, { title, diagram }: PdfDiagramProps) =>
  h.figure.children(
    title ? h.figcaption.children(title) : null,
    h.div.class("pdf-diagram").attr(PDF_DIAGRAM_ATTRIBUTE, diagram),
  );
