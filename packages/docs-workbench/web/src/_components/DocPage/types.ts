import type { AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Schema } from "effect";

export const WorkbenchMode = Schema.Literals(["edit", "annotate"]);
export type WorkbenchMode = typeof WorkbenchMode.Type;

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** Host data with no data encoding of its own: it compares by identity. */
export const byIdentity = <A>(is: (value: unknown) => value is A) => {
  const declared = Schema.declare(is);
  return Schema.overrideToEquivalence<typeof declared>(() => (a, b) => a === b)(declared);
};

/**
 * A validated doc.json document, held by reference: the editor compares the
 * object it saved with the `document` prop to skip its reseed.
 */
export const DocDocumentData = byIdentity(
  (value: unknown): value is DocDocument =>
    isObject(value) &&
    typeof (value as DocDocument).root === "string" &&
    isObject((value as DocDocument).blocks),
);

/** The open page's document and the hash it was read at. */
export const BundleState = Schema.Struct({ doc: DocDocumentData, hash: Schema.String });
export type BundleState = typeof BundleState.Type;

/** A bundle's annotations.json, held by reference. */
export const AnnotationsData = byIdentity(
  (value: unknown): value is AnnotationsDocument => isObject(value) && Array.isArray((value as AnnotationsDocument).annotations),
);

const Region = Schema.Struct({ x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number });

/** The pinned annotate target (docs-viewer's `PlannotatorSelection`), as data. */
export const DocSelection = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("block"),
    blockId: Schema.String,
    label: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("canvas-object"),
    canvasSrc: Schema.String,
    objectId: Schema.optionalKey(Schema.String),
    connectionId: Schema.optionalKey(Schema.String),
    region: Schema.optionalKey(Region),
    label: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("text-range"),
    blockId: Schema.String,
    start: Schema.Number,
    end: Schema.Number,
    quote: Schema.String,
    label: Schema.optionalKey(Schema.String),
  }),
]);
export type DocSelection = typeof DocSelection.Type;

/** A box in the content coordinates of the annotate container. */
export const OverlayRect = Schema.Struct({ top: Schema.Number, left: Schema.Number, width: Schema.Number, height: Schema.Number });
export type OverlayRect = typeof OverlayRect.Type;
