import { Schema } from "effect"

"use client";

/**
 * Shared reference identity (D27, design doc §9.2): one link model used by
 * both doc.json delta `reference` spans and canvas `links[].target`. Lives in
 * docs-model as the neutral home — interactive-canvas imports this type and
 * aliases its on-disk `InteractiveCanvasLink.target` shape to it (see
 * schema.ts). docs-model itself must never import from interactive-canvas.
 */
export const SpectreRef = Schema.Struct({
  kind: Schema.mutableKey(Schema.Literals(["doc", "source"])),
  /** Repo-relative path (D27) — no registry/absolute paths in v1. */
  path: Schema.mutableKey(Schema.String),
  symbol: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  line: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  section: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  label: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type SpectreRef = typeof SpectreRef.Type

/**
 * Retired section intros lived at `<section>/00-overview`. Collapse trailing
 * aliases while keeping a bare `00-overview` and other paths as supplied.
 */
export function collapseLegacyOverviewPath(path: string): string {
  const suffix = "/00-overview";
  const withoutTrailingSlashes = path.replace(/\/+$/, "");
  let candidate = withoutTrailingSlashes;

  while (candidate.endsWith(suffix)) {
    candidate = candidate.slice(0, -suffix.length);
  }

  return candidate === withoutTrailingSlashes ? path : candidate;
}

export const SpectreRefValidationIssue = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  message: Schema.mutableKey(Schema.String)
})
export type SpectreRefValidationIssue = typeof SpectreRefValidationIssue.Type

export const SpectreRefValidationResult = Schema.Union([Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(true)), ref: Schema.mutableKey(SpectreRef) }), Schema.Struct({ ok: Schema.mutableKey(Schema.Literal(false)), issues: Schema.mutableKey(Schema.mutable(Schema.Array(SpectreRefValidationIssue))) })])
export type SpectreRefValidationResult = typeof SpectreRefValidationResult.Type

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validates a raw value as a SpectreRef. Pure, no throw — returns a typed
 * issue list on failure (mirrors interactive-canvas/schema.ts style).
 */
export function validateSpectreRef(value: unknown, path = "$"): SpectreRefValidationResult {
  const issues: SpectreRefValidationIssue[] = [];
  if (!isRecord(value)) {
    return { ok: false, issues: [{ path, message: "Reference must be an object." }] };
  }
  if (value.kind !== "doc" && value.kind !== "source") {
    issues.push({ path: `${path}.kind`, message: 'Reference kind must be "doc" or "source".' });
  }
  if (typeof value.path !== "string" || value.path.trim().length === 0) {
    issues.push({ path: `${path}.path`, message: "Reference requires a non-empty repo-relative path." });
  }
  if (value.symbol !== undefined && typeof value.symbol !== "string") {
    issues.push({ path: `${path}.symbol`, message: "Reference symbol must be a string." });
  }
  if (value.line !== undefined && !isFiniteNumber(value.line)) {
    issues.push({ path: `${path}.line`, message: "Reference line must be a finite number." });
  }
  if (value.section !== undefined && typeof value.section !== "string") {
    issues.push({ path: `${path}.section`, message: "Reference section must be a string." });
  }
  if (value.label !== undefined && typeof value.label !== "string") {
    issues.push({ path: `${path}.label`, message: "Reference label must be a string." });
  }
  if (issues.length > 0) return { ok: false, issues };

  // Only defined keys — undefined-valued props would survive into the
  // in-memory doc (serialization drops them, but key-counting equality in
  // the editor's diff would see phantom differences).
  const ref: SpectreRef = {
    kind: value.kind as "doc" | "source",
    path: value.path as string,
  };
  if (typeof value.symbol === "string") ref.symbol = value.symbol;
  if (isFiniteNumber(value.line)) ref.line = value.line;
  if (typeof value.section === "string") ref.section = value.section;
  if (typeof value.label === "string") ref.label = value.label;
  return { ok: true, ref };
}
