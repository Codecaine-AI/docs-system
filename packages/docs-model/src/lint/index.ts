import { processOutlinePhaseTitleCaseRule, processOutlineRootRule } from '../components/process-outline/lint';
import { interactionSurfaceExampleMissingRule, interactionSurfaceFieldShapeRule, interactionSurfaceReturnsProseRule } from '../components/interaction-surface/lint';
import { codeLintRules } from '../components/code/lint';
import { pseudocodeCodeSyntaxRule } from "../components/pseudocode/lint";
import { componentTreeBareEllipsisRule } from '../components/component-tree/lint';
import { stackBadgeRepeatsNameRule } from '../components/stack/lint';
import type { DocDocument } from "../doc-schema";
import { writingRules } from "../writing/rules";
import { pageStructureRules } from "../page-structure/rules";
import { runLintRules } from "./engine";
import { bundleRelativeSrcRule } from "./bundle-relative-src";
import { layoutRules } from "../layout/rules";
import type { LintOptions, LintReport } from "./types";
export * from "./types";
export { formatLintReport, runLintRules, validateLintRules } from "./engine";
export {
  MAX_CONSECUTIVE_PROSE_PARAGRAPHS,
  MAX_PAGE_PROSE_WORDS,
  MAX_SECTION_PROSE_WORDS,
  pageDensityRules,
  sectionProseRule,
  totalProseRule,
  wallOfTextRule,
} from "../page-structure/page-density";
export {
  MAX_TABLE_CELL_WORDS,
  MAX_TABLE_COLUMNS,
  structuredTableCellDensityRule,
  structuredTableColumnCapRule,
  structuredTableEmptyRowsRule,
  structuredTableHeaderNamesRule,
  structuredTableLintRules,
  structuredTableSingleRowRule,
} from "../components/structured-table/lint";
export {
  MAX_CODE_LINES,
  codeAnnotationNoteRule,
  codeEmptyRule,
  codeExtraLintRules,
  codeFencedBodyRule,
  codeLengthRule,
} from "../components/code/lint";
export {
  stateShapeExampleConsistencyRule,
  stateShapeExampleMissingRule,
  stateShapeFieldDescriptionRule,
  stateShapeLintRules,
  stateShapeNameRule,
  stateShapeSourceRule,
} from "../components/state-shape/lint";
export {
  MAX_FILE_TREE_NOTE_WORDS,
  fileTreeDuplicatePathRule,
  fileTreeEmptyEntriesRule,
  fileTreeLintRules,
  fileTreeNoteLengthRule,
  fileTreePathFormatRule,
  fileTreeRenameFromRule,
  isValidListedPath,
} from "../components/file-tree/lint";
export {
  MAX_HTML_VISIBLE_WORDS,
  findExternalSubresources,
  htmlEmptyRule,
  htmlExternalResourceRule,
  htmlLintRules,
  htmlScriptFlagRule,
  htmlTextHeavyRule,
  visibleHtmlWordCount,
} from "../components/rich-text/html-lint";
export {
  MAX_PROCESS_OUTLINE_DEPTH,
  MAX_PROCESS_OUTLINE_STEP_WORDS,
  processOutlineDepthCapRule,
  processOutlineEmptyStepRule,
  processOutlineExtraLintRules,
  processOutlineNotationPrefixRule,
  processOutlineStepLengthRule,
} from "../components/process-outline/lint";
export {
  interactionSurfaceDuplicateOperationRule,
  interactionSurfaceEmptyOperationsRule,
  interactionSurfaceExtraLintRules,
  interactionSurfaceOperationDescriptionRule,
  interactionSurfaceParamDescriptionRule,
  interactionSurfaceReturnExampleJsonRule,
} from "../components/interaction-surface/lint";
export {
  sequenceExtraLintRules,
  sequenceSrcMissingRule,
} from "../components/sequence/lint";
export {
  MAX_PSEUDOCODE_CODE_CHARS,
  MAX_PSEUDOCODE_LINES,
  pseudocodeDiffNoChangesRule,
  pseudocodeEmptyRule,
  pseudocodeExtraLintRules,
  pseudocodeFencedBodyRule,
  pseudocodeLengthRule,
  pseudocodeLineWidthRule,
} from "../components/pseudocode/lint";
export {
  mediaAppEmbedAppMissingRule,
  mediaAppEmbedParamsPrefixRule,
  mediaAppEmbedTitleMissingRule,
  mediaImageAltGenericRule,
  mediaImageGridBundleSrcRule,
  mediaImageGridDuplicateSrcRule,
  mediaImageGridLabelMissingRule,
  mediaImageGridMinItemsRule,
  mediaImageSrcMissingRule,
  mediaLintRules,
  mediaVideoSourceMissingRule,
  mediaVideoTitleMissingRule,
  mediaVideoUrlSchemeRule,
} from "../components/rich-text/media-lint";
export {
  STACK_BOUNDARY_MIN_WORDS,
  STACK_DETAIL_MAX_CHARS,
  isStackBadgeFilePath,
  stackBadgeFilePathRule,
  stackDetailLengthRule,
  stackEmptyNodesRule,
  stackExtraLintRules,
  stackVagueBoundaryRule,
} from "../components/stack/lint";
export {
  callStackBranchEmptyRule,
  callStackBranchPrefixRule,
  callStackCommentLengthRule,
  callStackEmptyFramesRule,
  callStackLintRules,
  callStackSourceFormatRule,
} from "../components/call-stack/lint";
export {
  componentTreeBranchEmptyRule,
  componentTreeBranchPrefixRule,
  componentTreeCommentLengthRule,
  componentTreeEmptyNodesRule,
  componentTreeExtraLintRules,
  componentTreeMemoHookRule,
  componentTreeSourceFormatRule,
} from "../components/component-tree/lint";
export {
  fileExplorerLintRules,
  fileExplorerTitleIsPathRule,
  isFileExplorerPathTitle,
} from "../components/file-explorer/lint";
export {
  CHART_LIMITS,
  CHART_TITLE_MAX,
  chartCapRule,
  chartDatesRule,
  chartFocalRule,
  chartLintRules,
  chartMinRule,
  chartTextRule,
  chartThresholdRule,
  chartUniqueIdRule,
} from "../components/chart/lint";
export {
  WORKFLOW_TREE_MAX_POINTS,
  WORKFLOW_TREE_TITLE_MAX_WORDS,
  WORKFLOW_TREE_TITLE_MIN_WORDS,
  workflowTreeLintRules,
  workflowTreePointCountRule,
  workflowTreePointRepeatsRule,
  workflowTreePointTitleCaseRule,
  workflowTreeTitleCaseRule,
  workflowTreeTitleLengthRule,
  workflowTreeTitlePlainRule,
  workflowTreeTitleCaseViolations,
  workflowTreeTitleRef,
} from "../components/workflow-tree/lint";
export {
  OUTLINE_COMMENT_MAX_WORDS,
  hasBranchQuestionPrefix,
  isValidOutlineSource,
} from "../components/shared/outline-lint";
export const lintRules = [
  ...pageStructureRules,
  ...writingRules,
  processOutlineRootRule,
  processOutlinePhaseTitleCaseRule,
  interactionSurfaceReturnsProseRule,
  ...codeLintRules,
  pseudocodeCodeSyntaxRule,
  componentTreeBareEllipsisRule,
  interactionSurfaceExampleMissingRule,
  interactionSurfaceFieldShapeRule,
  stackBadgeRepeatsNameRule,
  bundleRelativeSrcRule,
  ...layoutRules,
];
export function lintDocument(
  document: DocDocument,
  options: LintOptions,
): LintReport {
  return runLintRules(document, options, lintRules);
}

export { headingCaseFixOps } from "../page-structure/heading-title-case";
export { titleHeadingFixOps } from "../page-structure/title-heading";
