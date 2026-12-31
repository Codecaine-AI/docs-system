import type { SequenceDocument } from "@codecaine-ai/sequence/schema";

/** The same name on the inline control, published link and full-screen viewer. */
export const diagramLabel = (kind: "canvas" | "sequence", title?: string, sidecarTitle?: string) =>
  title?.trim() || sidecarTitle?.trim() || (kind === "canvas" ? "Canvas" : "Sequence diagram");

/** The host owns the name. Lay out just the drawing, without reserving space for a second title. */
export const sequenceDrawing = ({ title: _title, ...drawing }: SequenceDocument): SequenceDocument => drawing;
