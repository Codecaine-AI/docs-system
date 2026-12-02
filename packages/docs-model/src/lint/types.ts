import type { DocBlock, DocDocument } from "../doc-schema";
import { Schema } from "effect"
export const LintPhase = Schema.Literals(["draft", "complete"])
export type LintPhase = typeof LintPhase.Type
export const LintSeverity = Schema.Literals(["error", "warning"])
export type LintSeverity = typeof LintSeverity.Type
export const RuleMatch = Schema.Struct({
  blockId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  field: Schema.mutableKey(Schema.String),
  message: Schema.mutableKey(Schema.String),
  evidence: Schema.mutableKey(Schema.String),
  /** Overrides the rule's suggestion when a finding can name its exact fix. */
  suggestion: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type RuleMatch = typeof RuleMatch.Type
export const LintFinding = Schema.Struct({
  ...RuleMatch.fields,
  audit: Schema.mutableKey(Schema.optional(Schema.Struct({ id: Schema.mutableKey(Schema.String), severity: Schema.mutableKey(LintSeverity) }))),
  ruleId: Schema.mutableKey(Schema.String),
  severity: Schema.mutableKey(LintSeverity),
  suggestion: Schema.mutableKey(Schema.String),
  docsPath: Schema.mutableKey(Schema.String),
  introduced: Schema.mutableKey(Schema.Boolean)
})
export type LintFinding = typeof LintFinding.Type
export const LintReport = Schema.Struct({
  phase: Schema.mutableKey(LintPhase),
  findings: Schema.mutableKey(Schema.mutable(Schema.Array(LintFinding))),
  blocking: Schema.mutableKey(Schema.mutable(Schema.Array(LintFinding)))
})
export type LintReport = typeof LintReport.Type
// Port note (S-STRUCT): LintOptions stays a TypeScript type: it uses the imported type DocDocument.
export interface LintOptions {
  phase: LintPhase;
  baseline?: DocDocument;
}
// Port note (S-STRUCT): LintContext stays a TypeScript type: it uses the imported type DocDocument.
export interface LintContext {
  document: DocDocument;
  blocks: DocBlock[];
}
export interface LintRule {
  audit?: { id: string; severity: LintSeverity };
  id: string;
  docsPath: string;
  severity: LintSeverity;
  enforcement: readonly LintPhase[];
  applicability: string;
  exclusions: readonly string[];
  suggestion: string;
  check(context: LintContext): RuleMatch[];
}
