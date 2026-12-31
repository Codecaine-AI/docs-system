"use client";

import type { Static, TObject } from "@sinclair/typebox";
import type { DeltaSpan, DocBlock, DocBlockType, DocValidationIssue } from "../doc-schema";
import { Schema } from "effect"

// Port note (S-STRUCT): ComponentManifest stays a TypeScript type: it uses the imported type DocBlockType.
export type ComponentManifest = {
  /** Component name — folder name, discovery key, viewer mirror key. */
  name: string;
  /** The block types this component owns (bundles together must partition DOC_BLOCK_TYPES). */
  ownedTypes: readonly DocBlockType[];
  /** Agent-facing, one paragraph: what this editing world is. */
  description: string;
  /** Selection guidance owned by the component; required by the authoring catalog. */
  authoring?: { whenToUse: string; example: string; docsPath: string };
};

export type BlockStateDefinition = {
  /** Closed schema for new blocks, blank inserts and tool discovery. */
  schema: TObject;
  /** Closed superset for saved blocks. Extra properties can only be carried forward or removed. */
  storedSchema?: TObject;
  /** Per-type fact (D10): does this type carry delta text? */
  carriesText: boolean;
  /**
   * Optional custom invariants beyond the schema (canonical-form rules etc.).
   * Runs only after the schema passes; issue paths must be built on
   * `basePath` (e.g. `${basePath}.rows[1][2]`).
   */
  check?(props: Record<string, unknown>, basePath: string): DocValidationIssue[];
  /**
   * Optional findings to use when the schema fails, in place of the generic
   * schema errors. A type whose schema holds a union of shapes uses it to
   * name only the fields of the shape its discriminator picks. Return null
   * to keep the generic errors.
   */
  schemaIssues?(props: Record<string, unknown>, basePath: string): DocValidationIssue[] | null;
};

// Port note (S-ALIAS): ComponentActionResult stays a TypeScript type: it uses the imported type DeltaSpan.
export type ComponentActionResult =
  | {
      ok: true;
      props: Record<string, unknown>;   // shallow-merge patch; a key set to undefined removes that prop
      /** Optional whole replacement of the block's delta text (text-carrying types only). */
      text?: DeltaSpan[];
    }
  | { ok: false; issues: DocValidationIssue[] };

export type ComponentAction<P extends TObject = TObject> = {
  action: string;                 // "<blockType>.<verb>" — key format unchanged from today
  blockType: DocBlockType;
  description: string;
  params: P;                      // validated by the DISPATCHER before apply; served verbatim in P2
} & (
  | { apply(block: DocBlock, params: Static<P>): ComponentActionResult }
  | { forward: { authority: string } }
);

export const ProjectionContext = Schema.Struct({
  /** list-item support: nesting depth + index within the current consecutive run. */
  listDepth: Schema.mutableKey(Schema.Number),
  listIndex: Schema.mutableKey(Schema.Number)
})
export type ProjectionContext = typeof ProjectionContext.Type

export type ComponentBundle = {
  manifest: ComponentManifest;
  states: Partial<Record<DocBlockType, BlockStateDefinition>>;  // boot check makes it total over ownedTypes
  actions: readonly ComponentAction[];
  agentView(block: DocBlock, ctx: ProjectionContext): string | null;
};
