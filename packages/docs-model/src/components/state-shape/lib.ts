"use client";

import { cloneField } from "../shared/field";
import type { Field } from "../shared/field";

export function fieldsPatch(fields: Field[]): Record<string, unknown> {
  return { fields: fields.map(cloneField) };
}

type FieldLocation = { siblings: Field[]; index: number };

/** Resolve a parent path and create its child list if needed. An empty path names the root list. */
export function resolveChildList(fields: Field[], path: string | undefined): Field[] | undefined {
  if (!path) return fields;
  const parent = resolveField(fields, path);
  if (!parent) return undefined;
  return (parent.siblings[parent.index].fields ??= []);
}

/** Preserve existing dot paths, then accept a unique match using literal field names. */
export function resolveField(fields: Field[], path: string): FieldLocation | undefined {
  if (!path) return undefined;
  const legacy = resolveSegments(fields, path.split("."));
  if (legacy) return legacy;

  let match: FieldLocation | undefined;
  for (const candidate of matchingFields(fields, path)) {
    if (match) return undefined;
    match = candidate;
  }
  return match;
}

function resolveSegments(fields: Field[], segments: string[]): FieldLocation | undefined {
  let siblings = fields;
  for (const segment of segments.slice(0, -1)) {
    const node = siblings.find((field) => field.name === segment);
    if (!node?.fields) return undefined;
    siblings = node.fields;
  }
  const index = siblings.findIndex((field) => field.name === segments[segments.length - 1]);
  return index === -1 ? undefined : { siblings, index };
}

function* matchingFields(siblings: Field[], path: string): Iterable<FieldLocation> {
  for (const [index, field] of siblings.entries()) {
    if (field.name === path) yield { siblings, index };
    if (field.fields && path.startsWith(field.name + ".")) {
      yield* matchingFields(field.fields, path.slice(field.name.length + 1));
    }
  }
}

/** Visit duplicates in field order, reporting each repeated name before its children. */
export function* duplicateFields(
  fields: readonly Field[],
  basePath = "",
): Iterable<{ name: string; path: string }> {
  const seen = new Set<string>();
  for (const [index, field] of fields.entries()) {
    const path = `${basePath}[${index}]`;
    if (seen.has(field.name)) yield { name: field.name, path: `${path}.name` };
    seen.add(field.name);
    if (field.fields) {
      yield* duplicateFields(field.fields, `${path}.fields`);
    }
  }
}

/** First duplicated sibling name anywhere in the tree, or undefined when unique throughout. */
export function duplicateFieldName(fields: readonly Field[]): string | undefined {
  for (const { name } of duplicateFields(fields)) return name;
  return undefined;
}

/** Parse an example while retaining the text used for storage and edits. */
export function parseStateShapeExample(raw: unknown): { raw: string; value: unknown } | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  try {
    return { raw, value: JSON.parse(raw) };
  } catch {
    return undefined;
  }
}
