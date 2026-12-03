import type { LintRule, RuleMatch } from "../../lint/types";
import { createOutlineLintRules, flattenOutlineRows } from "../shared/outline-lint";
import type { OutlineRow } from "../shared/outline-rows";
import { readComponentTree } from "./state";

const COMPONENT_TREE_DOCS_PATH = "10-system-design/40-block-vocabulary/30-trees-and-paths/40-component-tree";
const MEMO_HOOK_RE = /\b(?:useMemo|useCallback)\s*(?:<[^>]*>)?\s*\(/;

/**
 * True when a row's opening tag holds an ellipsis outside braces, parentheses, brackets and quotes, such as
 * `<Pane a={a} …>`, where it stands for dropped props. Inside them it is a value (`{…}`) or a spread
 * (`{...props}`, `useFoo(...args)`), and after the tag's closing `>` it is child text (`<div>Loading…</div>`):
 * all are valid JSX.
 */
function hasBareEllipsis(text: string): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quote) { if (char === "\\") i++; else if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if ("{([".includes(char)) depth++;
    else if ("})]".includes(char)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && char === ">") return false;
    else if (depth === 0 && (char === "…" || text.startsWith("...", i))) return true;
  }
  return false;
}

const walk = (rows: readonly OutlineRow[], path: number[], out: { row: OutlineRow; path: number[] }[]) => {
  rows.forEach((row, index) => { out.push({ row, path: [...path, index] }); walk(row.children, [...path, index], out); });
  return out;
};

/**
 * A component row is copied JSX, so a bare `…` for dropped props reads as broken code. Round 2 of the
 * component-tree climb wrote `<StyleRailPanel settings={settings} …>`, and every Sol sample called it
 * invalid JSX. The ellipsis also wrapped onto a line of its own.
 */
export const componentTreeBareEllipsisRule: LintRule = {
  id: "component-tree.bare-ellipsis",
  docsPath: COMPONENT_TREE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The text of each component and hook row in a Component Tree block.",
  exclusions: ["An omitted value written as {…}", "A spread such as {...props}", "A spread argument such as useFoo(...args)", "Child text after the opening tag, such as <div>Loading…</div>", "An ellipsis inside a string", "A branch row"],
  suggestion: "Drop the props that do not explain composition with no marker, such as <Pane settings={settings}>. Write an omitted value as {…}.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "component-tree") return [];
      return walk(readComponentTree(block), [], []).flatMap(({ row, path }) => {
        if (row.kind === "branch" || !hasBareEllipsis(row.text)) return [];
        return [{
          blockId: block.id,
          field: `props.nodes${path.map((i, depth) => (depth ? `.nodes[${i}]` : `[${i}]`)).join("")}.text`,
          evidence: row.text,
          message: `The row ${row.text} uses a bare … for dropped props, which is not valid JSX. Drop those props with no marker, and write an omitted value as {…}.`,
        }];
      });
    });
  },
};

const outlineRules = createOutlineLintRules({
  blockType: "component-tree",
  childKey: "nodes",
  emptyRuleId: "component-tree.empty-nodes",
  emptyEvidence: "empty-nodes",
  emptyNoun: "node",
  docsPath: COMPONENT_TREE_DOCS_PATH,
  readRows: readComponentTree,
});

export const componentTreeEmptyNodesRule: LintRule = outlineRules.emptyRule;
export const componentTreeBranchEmptyRule: LintRule = outlineRules.branchEmptyRule;
export const componentTreeBranchPrefixRule: LintRule = outlineRules.branchPrefixRule;
export const componentTreeSourceFormatRule: LintRule = outlineRules.sourceFormatRule;
export const componentTreeCommentLengthRule: LintRule = outlineRules.commentLengthRule;

export const componentTreeMemoHookRule: LintRule = {
  id: "component-tree.memo-hook",
  docsPath: COMPONENT_TREE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Non-branch rows in a Component Tree block.",
  exclusions: ["Branch rows"],
  suggestion: "Remove useMemo and useCallback rows from the component tree. Describe memoization in prose or pseudocode instead.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "component-tree") continue;
      for (const { row, field } of flattenOutlineRows(readComponentTree(block), "nodes", "props.nodes")) {
        if (row.kind === "branch") continue;
        if (MEMO_HOOK_RE.test(row.text)) {
          matches.push({
            blockId: block.id,
            field: `${field}.text`,
            evidence: row.text,
            message: `Component tree row "${row.text}" includes useMemo or useCallback. Keep hook rows to hooks the page is specifically about.`,
          });
        }
      }
    }
    return matches;
  },
};

export const componentTreeExtraLintRules: readonly LintRule[] = [
  componentTreeEmptyNodesRule,
  componentTreeBranchEmptyRule,
  componentTreeBranchPrefixRule,
  componentTreeMemoHookRule,
  componentTreeSourceFormatRule,
  componentTreeCommentLengthRule,
];
