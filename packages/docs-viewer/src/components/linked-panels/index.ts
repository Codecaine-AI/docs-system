/**
 * linked-panels — the shared layer under the state-shape,
 * interaction-surface, and code doc blocks: one linking engine
 * (LinkGroup / linkTarget / LinkTarget), numbered code panels
 * (CodeLines / NumberedLine), and the L#–# range chip (RangeChip).
 * Class constants and consumed theme tokens live in ./classes.
 */

export {
  LinkGroup,
  LinkTarget,
  linkTarget,
  type LinkGroupParts,
  type LinkKey,
  type LinkTargetState,
} from "./LinkGroup";
export { CodeLines, NumberedLine, type LinkedCodeLine } from "./CodeLines";
export { RangeChip, formatLineRange, formatLinesKey } from "./RangeChip";
export * from "./classes";
