"use client";

import { Type } from "@sinclair/typebox";
import type { DocBlock } from "../../doc-schema";
import { FieldSchema, readFields } from "../shared/field";
import type { Field } from "../shared/field";
import type { BlockStateDefinition } from "../types";

export const INTERACTION_SURFACE_KINDS = ["action", "query", "event"] as const;

export type InteractionSurfaceKind = (typeof INTERACTION_SURFACE_KINDS)[number];

// Port note (S-ALIAS): InteractionSurfaceParam stays a TypeScript type: it uses the imported type Field.
/** Operation params are shared recursive Field nodes (see ../shared/field). */
export type InteractionSurfaceParam = Field;

// Port note (S-STRUCT): InteractionSurfaceOperation stays a TypeScript type: it uses InteractionSurfaceParam, which stays a TypeScript type.
export type InteractionSurfaceOperation = {
  /** Operation signature name, e.g. "file-tree.addEntry". */
  name: string;
  description?: string;
  params?: InteractionSurfaceParam[];
  returns?: string;
  returnShape?: { fields: Field[]; example?: string };
  /**
   * Authored code text of one example invocation, e.g.
   * `file-tree.addEntry({\n  path: "src/config.ts",\n})`. Never inferred.
   */
  exampleCall?: string;
  kind?: InteractionSurfaceKind;
};

/**
 * True when an operation's name is already a call, such as `docPeekReducer(state, { type: "open" })` for one action
 * of a reducer that takes a tagged union. Renderers print such a name as written and add no parameter list of their own.
 */
export function isCallFormName(name: string): boolean {
  return /\)\s*$/.test(name) && name.includes("(");
}

const InteractionSurfaceParamSchema = FieldSchema;

export const InteractionSurfaceReturnShapeSchema = Type.Object({
  fields: Type.Array(FieldSchema),
  example: Type.Optional(Type.String()),
}, { additionalProperties: false });

const InteractionSurfaceOperationSchema = Type.Object(
  {
    name: Type.String(),
    description: Type.Optional(Type.String()),
    params: Type.Optional(Type.Array(InteractionSurfaceParamSchema)),
    returns: Type.Optional(Type.String()),
    returnShape: Type.Optional(InteractionSurfaceReturnShapeSchema),
    exampleCall: Type.Optional(Type.String()),
    kind: Type.Optional(
      Type.Union([
        Type.Literal("action"),
        Type.Literal("query"),
        Type.Literal("event"),
      ]),
    ),
  },
  { additionalProperties: false },
);

export const InteractionSurfaceState = Type.Object(
  {
    title: Type.Optional(Type.String()),
    operations: Type.Array(InteractionSurfaceOperationSchema),
  },
  { additionalProperties: false },
);

export const interactionSurfaceState: BlockStateDefinition = {
  schema: InteractionSurfaceState,
  carriesText: false,
};

function isInteractionSurfaceKind(value: unknown): value is InteractionSurfaceKind {
  return (
    typeof value === "string" &&
    (INTERACTION_SURFACE_KINDS as readonly string[]).includes(value)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Tolerant read: skips malformed entries, always returns fresh objects. */
export function readInteractionSurfaceOperations(block: DocBlock): InteractionSurfaceOperation[] {
  return storedInteractionSurfaceOperations(block).filter((operation) => operation.name.length > 0);
}

/** The list an action writes back: the tolerant read plus the unnamed operations, which the write schema accepts. */
export function storedInteractionSurfaceOperations(block: DocBlock): InteractionSurfaceOperation[] {
  const raw = block.props.operations;
  if (!Array.isArray(raw)) return [];
  const operations: InteractionSurfaceOperation[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== "string") continue;
    const operation: InteractionSurfaceOperation = { name: item.name };
    if (typeof item.description === "string" && item.description.length > 0) {
      operation.description = item.description;
    }
    if (Array.isArray(item.params)) {
      operation.params = readFields(item.params);
    }
    if (typeof item.returns === "string" && item.returns.length > 0) operation.returns = item.returns;
    if (isRecord(item.returnShape) && Array.isArray(item.returnShape.fields)) {
      operation.returnShape = { fields: readFields(item.returnShape.fields) };
      if (typeof item.returnShape.example === "string") operation.returnShape.example = item.returnShape.example;
    }
    if (typeof item.exampleCall === "string" && item.exampleCall.length > 0) operation.exampleCall = item.exampleCall;
    if (isInteractionSurfaceKind(item.kind)) operation.kind = item.kind;
    operations.push(operation);
  }
  return operations;
}
