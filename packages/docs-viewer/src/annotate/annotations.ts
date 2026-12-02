import { Schema } from "effect"

/**
 * Docs annotation target/anchor shapes, mirrored from Spectre
 * lib/projects-api (type-only — docs-targeting.ts builds these; the host
 * owns whatever HTTP contract persists them).
 */

export const DocsSourceRange = Schema.Struct({
  start_offset: Schema.mutableKey(Schema.Number),
  end_offset: Schema.mutableKey(Schema.Number)
})
export type DocsSourceRange = typeof DocsSourceRange.Type

export const DocsTargetKind = Schema.Literals(["text_range", "block", "visual_point", "custom_element"])
export type DocsTargetKind = typeof DocsTargetKind.Type

export const DocsTarget = Schema.Struct({
  kind: Schema.mutableKey(DocsTargetKind),
  label: Schema.mutableKey(Schema.String),
  block_id: Schema.mutableKey(Schema.optionalKey(Schema.NullOr(Schema.String))),
  block_type: Schema.mutableKey(Schema.optionalKey(Schema.NullOr(Schema.String))),
  text_quote: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  source_range: Schema.mutableKey(Schema.optionalKey(Schema.NullOr(DocsSourceRange))),
  x: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  y: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  element_id: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  element_type: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type DocsTarget = typeof DocsTarget.Type

export const DocsAnchor = Schema.Struct({
  document_path: Schema.mutableKey(Schema.String),
  content_hash: Schema.mutableKey(Schema.String),
  block_id: Schema.mutableKey(Schema.optionalKey(Schema.NullOr(Schema.String))),
  source_range: Schema.mutableKey(Schema.optionalKey(Schema.NullOr(DocsSourceRange))),
  text_quote: Schema.mutableKey(Schema.String),
  context_before: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  context_after: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  target_kind: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  target: Schema.mutableKey(Schema.optionalKey(DocsTarget))
})
export type DocsAnchor = typeof DocsAnchor.Type
