"use client";

import { TypeCompiler } from "@sinclair/typebox/compiler";
import type { DocBlockType, DocValidationIssue } from "../doc-schema";
import { schemaIssues } from "./define";
import { ALL_COMPONENTS } from "./roster";

const stateChecks = new Map(
  ALL_COMPONENTS.flatMap((component) =>
    component.manifest.ownedTypes.map((type) => {
      const state = component.states[type];
      if (!state) throw new Error(`No component state registered for block type "${type}".`);
      return [type, { compiled: TypeCompiler.Compile(state.schema), state }] as const;
    }),
  ),
);

export function checkStateProps(
  type: DocBlockType,
  props: Record<string, unknown>,
): DocValidationIssue[] {
  const entry = stateChecks.get(type);
  if (!entry) throw new Error(`No compiled component state registered for block type "${type}".`);
  if (!entry.compiled.Check(props)) {
    return schemaIssues(entry.compiled.Errors(props), "$.op.props");
  }
  // Custom per-component invariants (e.g. structured-table's canonical cell
  // form) run only once the schema itself passes.
  return entry.state.check?.(props, "$.op.props") ?? [];
}
