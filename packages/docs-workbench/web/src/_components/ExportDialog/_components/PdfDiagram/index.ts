import type { Html } from "@effect/ui/html";

/**
 * The attribute that marks an empty `.pdf-diagram` holder with its diagram's
 * key (`src:view`). Effect UI renders no raw HTML, so the print snapshot fills
 * each holder with its scoped SVG after parsing, and drops the attribute.
 */
export const PDF_DIAGRAM_ATTRIBUTE = "data-pdf-diagram";

export type PdfDiagramProps = { readonly title: string | undefined; readonly diagram: string };

/** Preserve the figure's name without adding another heading above the drawing. */
export const PdfDiagram = <M,>(h: Html.H<M>, { title, diagram }: PdfDiagramProps) =>
  h.figure.attrs({ "aria-label": title?.trim() || undefined }).children(
    h.div.class("pdf-diagram").attr(PDF_DIAGRAM_ATTRIBUTE, diagram),
  );
