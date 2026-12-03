import type { LintRule } from "../../lint/types";
import { createOutlineLintRules } from "../shared/outline-lint";
import { readCallStack } from "./state";

const CALL_STACK_DOCS_PATH = "10-system-design/40-block-vocabulary/30-trees-and-paths/30-call-stack";

const rules = createOutlineLintRules({
  blockType: "call-stack",
  childKey: "frames",
  emptyRuleId: "call-stack.empty-frames",
  emptyEvidence: "empty-frames",
  emptyNoun: "frame",
  docsPath: CALL_STACK_DOCS_PATH,
  readRows: readCallStack,
});

export const callStackEmptyFramesRule: LintRule = rules.emptyRule;
export const callStackBranchEmptyRule: LintRule = rules.branchEmptyRule;
export const callStackBranchPrefixRule: LintRule = rules.branchPrefixRule;
export const callStackSourceFormatRule: LintRule = rules.sourceFormatRule;
export const callStackCommentLengthRule: LintRule = rules.commentLengthRule;

export const callStackLintRules: readonly LintRule[] = [
  callStackEmptyFramesRule,
  callStackBranchEmptyRule,
  callStackBranchPrefixRule,
  callStackSourceFormatRule,
  callStackCommentLengthRule,
];
