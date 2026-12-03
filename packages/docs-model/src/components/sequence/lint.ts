import type { LintRule, RuleMatch } from "../../lint/types";

const SEQUENCE_DOCS_PATH = "10-system-design/40-block-vocabulary/50-flow-and-diagrams/40-sequence";

/**
 * Every sequence block must point at a sidecar file (`props.src`) or legacy `props.sequenceId`.
 * Bundle-relative path format (`./assets/...`) is checked separately by `bundle-relative-src`.
 */
export const sequenceSrcMissingRule: LintRule = {
  id: "sequence.src-missing",
  docsPath: SEQUENCE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every Sequence block in a document.",
  exclusions: [],
  suggestion: "Create the sequence sidecar with docs_component_create and set props.src to the returned ./assets/sequences/<name>.sequence.json path.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "sequence") continue;
      const src = typeof block.props.src === "string" ? block.props.src.trim() : "";
      const sequenceId = typeof block.props.sequenceId === "string" ? block.props.sequenceId.trim() : "";
      if (!src && !sequenceId) {
        matches.push({
          blockId: block.id,
          field: "props.src",
          evidence: "missing-src",
          message: "Sequence block has no sidecar src. Create the sidecar with docs_component_create and set props.src.",
        });
      }
    }
    return matches;
  },
};

export const sequenceExtraLintRules: readonly LintRule[] = [
  sequenceSrcMissingRule,
];
