"use client";

import { Type } from "@sinclair/typebox";
import type { DocBlock, DocValidationIssue } from "../../doc-schema";
import { FieldSchema, readFields } from "../shared/field";
import type { Field } from "../shared/field";
import type { BlockStateDefinition } from "../types";
import { duplicateFields, parseStateShapeExample } from "./lib";

export type StateShapeSource = {
  /** Path of the defining source file, e.g. "packages/docs-model/src/doc-schema.ts". */
  path: string;
  /** Symbol within that file, e.g. "DocBlock". */
  symbol?: string;
};

export const StateShapeSourceSchema = Type.Object(
  {
    path: Type.String({ minLength: 1 }),
    symbol: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const StateShapeState = Type.Object(
  {
    name: Type.Optional(Type.String()),
    description: Type.Optional(Type.String()),
    source: Type.Optional(StateShapeSourceSchema),
    fields: Type.Array(FieldSchema),
    /** JSON text of an example INSTANCE of the shape (validity enforced by the custom check). */
    example: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

export const stateShapeState: BlockStateDefinition = {
  schema: StateShapeState,
  carriesText: false,
  check(props, basePath) {
    const issues: DocValidationIssue[] = [];
    for (const { name, path } of duplicateFields((props.fields ?? []) as Field[], `${basePath}.fields`)) {
      issues.push({ path, message: `Duplicate sibling field name "${name}".` });
    }
    // `example` must be JSON text of an example instance; runs after the
    // schema passes, so a present example is already a non-empty string.
    if (typeof props.example === "string" && !parseStateShapeExample(props.example)) {
      issues.push({
        path: `${basePath}.example`,
        message: "example does not parse as JSON.",
      });
    }
    return issues;
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Tolerant read: skips malformed entries, always returns fresh objects. */
export function readStateShapeFields(block: DocBlock): Field[] {
  return readFields(block.props.fields);
}

/** Tolerant read: undefined unless `example` is a non-empty string of valid JSON. */
export function readStateShapeExample(block: DocBlock): string | undefined {
  return parseStateShapeExample(block.props.example)?.raw;
}

/** Tolerant read: undefined unless `source` carries a non-empty string path. */
export function readStateShapeSource(block: DocBlock): StateShapeSource | undefined {
  const raw = block.props.source;
  if (!isRecord(raw) || typeof raw.path !== "string" || raw.path.length === 0) return undefined;
  const source: StateShapeSource = { path: raw.path };
  if (typeof raw.symbol === "string" && raw.symbol.length > 0) source.symbol = raw.symbol;
  return source;
}
