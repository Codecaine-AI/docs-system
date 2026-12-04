"use client";

import type { DocValidationIssue } from "../../doc-schema";
import { chartState, type ChartSpec } from "./state";

export type ChartRead = { ok: true; spec: ChartSpec } | { ok: false; issues: DocValidationIssue[] };

/**
 * Reads chart props for a renderer: the spec when the props pass every
 * shape check, or the findings when they do not. Lint rules (caps, focal,
 * ids) do not run here: a chart over its cap still draws.
 */
export function readChartSpec(props: Record<string, unknown>, basePath = "props"): ChartRead {
  const issues = chartStateIssues(props, basePath);
  return issues.length === 0 ? { ok: true, spec: props as unknown as ChartSpec } : { ok: false, issues };
}

function chartStateIssues(props: Record<string, unknown>, basePath: string): DocValidationIssue[] {
  const schemaFindings = chartState.schemaIssues?.(props, basePath) ?? [];
  if (schemaFindings.length > 0) return schemaFindings;
  return chartState.check?.(props, basePath) ?? [];
}
