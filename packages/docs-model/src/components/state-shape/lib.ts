"use client";

import { cloneField } from "../shared/field";
import type { Field } from "../shared/field";
import { invariant } from "../../lib/invariant";

export function fieldsPatch(fields: Field[]): Record<string, unknown> {
  return { fields: fields.map(cloneField) };
}

// Port note (S-STRUCT): FieldLocation stays a TypeScript type: it uses the imported type Field.
type FieldLocation = { siblings: Field[]; index: number };

/** Resolve a parent path and create its child list if needed. An empty path names the root list. */
export function resolveChildList(fields: Field[], path: string | undefined): Field[] | undefined {
  if (!path) return fields;
  const parent = resolveField(fields, path);
  if (!parent) return undefined;
  const field = parent.siblings[parent.index];
  invariant(field, `Field index ${parent.index} came from resolveField.`);
  return (field.fields ??= []);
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

/** First duplicated sibling name anywhere in the tree, or undefined when unique throughout. */
export function duplicateFieldName(fields: readonly Field[]): string | undefined {
  const seen = new Set<string>();
  for (const field of fields) {
    if (seen.has(field.name)) return field.name;
    seen.add(field.name);
    if (field.fields) {
      const nested = duplicateFieldName(field.fields);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}
