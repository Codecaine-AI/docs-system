"use client";

import { TypeCompiler } from "@sinclair/typebox/compiler";
import type { DocBlockType, DocValidationIssue } from "../doc-schema";
import { canvasComponent } from "./canvas";
import { codeComponent } from "./code";
import { schemaIssues } from "./define";
import { fileTreeComponent } from "./file-tree";
import { interactionSurfaceComponent } from "./interaction-surface";
import { richTextComponent } from "./rich-text";
import { sequenceComponent } from "./sequence";
import { stateShapeComponent } from "./state-shape";
import { structuredTableComponent } from "./structured-table";
import { processOutlineComponent } from "./process-outline";
import { stackComponent } from "./stack";
import { callStackComponent } from "./call-stack";
import { componentTreeComponent } from "./component-tree";
import { pseudocodeComponent } from "./pseudocode";
import { fileExplorerComponent } from "./file-explorer";
import { chartComponent } from "./chart";
import { workflowTreeComponent } from "./workflow-tree";
import type { ComponentBundle } from "./types";
import { invariant } from "../lib/invariant";

const COMPONENTS: readonly ComponentBundle[] = [
  richTextComponent,
  codeComponent,
  fileTreeComponent,
  structuredTableComponent,
  interactionSurfaceComponent,
  stateShapeComponent,
  canvasComponent,
  sequenceComponent,
  processOutlineComponent,
  stackComponent,
  callStackComponent,
  componentTreeComponent,
  pseudocodeComponent,
  fileExplorerComponent,
  chartComponent,
  workflowTreeComponent,
];

const stateChecks = new Map(
  COMPONENTS.flatMap((component) =>
    component.manifest.ownedTypes.map((type) => {
      const state = component.states[type];
      invariant(state, `No component state registered for block type "${type}".`);
      return [type, { compiled: TypeCompiler.Compile(state.schema), state }] as const;
    }),
  ),
);

export function checkStateProps(
  type: DocBlockType,
  props: Record<string, unknown>,
): DocValidationIssue[] {
  const entry = stateChecks.get(type);
  invariant(entry, `No compiled component state registered for block type "${type}".`);
  if (!entry.compiled.Check(props)) {
    const refined = entry.state.schemaIssues?.(props, "$.op.props");
    if (refined && refined.length > 0) return refined;
    return schemaIssues(entry.compiled.Errors(props), "$.op.props");
  }
  // Custom per-component invariants (e.g. structured-table's canonical cell
  // form) run only once the schema itself passes.
  return entry.state.check?.(props, "$.op.props") ?? [];
}
