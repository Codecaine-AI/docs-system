import type { LintRule, RuleMatch } from "../../lint/types";
import { readStack, type StackNode } from "./state";

const STACK_DOCS_PATH = "10-system-design/40-block-vocabulary/50-flow-and-diagrams/20-stack";
const LOWERCASE_FILE_NAME_RE = /^[a-z0-9._-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|py|go|rs|md|css|scss|html|yml|yaml|toml|sql|sh)$/;
const LEADING_PATH_PREFIX_RE = /^(?:\/|~\/|\.\.?\/|[a-zA-Z]:\\)/;
const KNOWN_ROOT_DIR_RE = /^(?:src|packages|apps|docs|scripts|lib|server|app|web|e2e|themes)\//;
export const STACK_BOUNDARY_MIN_WORDS = 3;
export const STACK_DETAIL_MAX_CHARS = 110;

const words = (text: string) => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** True when every word of the badge is already a word of the node name, such as `host` on "Host app". */
function badgeRepeatsName(node: StackNode): boolean {
  if (!node.badge) return false;
  const name = new Set(words(node.name));
  const badge = words(node.badge);
  return badge.length > 0 && badge.every((word) => name.has(word));
}

/**
 * True when a badge holds a file or folder path instead of a short role word.
 * Skips framework names (Node.js, Next.js) and slash labels (read/write, pub/sub, async/await, v2/v3, UI/UX).
 */
export function isStackBadgeFilePath(badge: string): boolean {
  const trimmed = badge.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (trimmed.includes("\\") || LEADING_PATH_PREFIX_RE.test(trimmed)) return true;
  if (trimmed.includes("/")) {
    const slashCount = (trimmed.match(/\//g) ?? []).length;
    if (slashCount >= 2) return true;
    if (KNOWN_ROOT_DIR_RE.test(trimmed)) return true;
    const segments = trimmed.split("/").filter(Boolean);
    return segments.some((seg) => LOWERCASE_FILE_NAME_RE.test(seg));
  }
  return LOWERCASE_FILE_NAME_RE.test(trimmed);
}

/**
 * A badge draws as the card's role word beside its name, so a badge that only repeats the name adds
 * nothing. Round 0 of the stack lane wrote `host` on "Host app", `client` on "Agent client" and `store`
 * on "Docs store on disk", and every judge flagged each one.
 */
export const stackBadgeRepeatsNameRule: LintRule = {
  id: "stack.badge-repeats-name",
  docsPath: STACK_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The badge of each node in a Stack block.",
  exclusions: ["A badge with a word that the name does not hold, such as `pure` on docs-model"],
  suggestion: "Give the badge a role word that the name does not state, such as `pure`, or remove the badge.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "stack") return [];
      const found: { node: StackNode; field: string }[] = [];
      const walk = (nodes: readonly StackNode[], field: string) => nodes.forEach((node, index) => {
        const here = `${field}[${index}]`;
        if (badgeRepeatsName(node)) found.push({ node, field: `${here}.badge` });
        if (node.children) walk(node.children, `${here}.children`);
      });
      walk(readStack(block).nodes, "props.nodes");
      return found.map(({ node, field }) => ({
        blockId: block.id,
        field,
        evidence: node.badge!,
        message: `The badge "${node.badge}" on "${node.name}" repeats the node name, so it adds no role.`,
      }));
    });
  },
};

export const stackEmptyNodesRule: LintRule = {
  id: "stack.empty-nodes",
  docsPath: STACK_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every stack block in a document.",
  exclusions: [],
  suggestion: "Add at least one named layer node to props.nodes, or remove the empty stack block.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "stack") continue;
      if (readStack(block).nodes.length === 0) {
        matches.push({
          blockId: block.id,
          field: "props.nodes",
          evidence: "empty-nodes",
          message: "Stack block has zero layer nodes. Add at least one node or remove the block.",
        });
      }
    }
    return matches;
  },
};

export const stackBadgeFilePathRule: LintRule = {
  id: "stack.badge-file-path",
  docsPath: STACK_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The badge of each node in a Stack block.",
  exclusions: ["Short non-path tags such as 'pure', 'host', or 'UI/UX'"],
  suggestion: "Move the file path into node.detail and set node.badge to a single role word or omit it.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "stack") continue;
      const walk = (nodes: readonly StackNode[], field: string) => {
        nodes.forEach((node, index) => {
          const here = `${field}[${index}]`;
          if (node.badge && isStackBadgeFilePath(node.badge)) {
            matches.push({
              blockId: block.id,
              field: `${here}.badge`,
              evidence: `${node.name}:${node.badge}`,
              message: `Badge "${node.badge}" on "${node.name}" looks like a file path. Put paths in detail and keep badge to a short role word.`,
            });
          }
          if (node.children) walk(node.children, `${here}.children`);
        });
      };
      walk(readStack(block).nodes, "props.nodes");
    }
    return matches;
  },
};

export const stackVagueBoundaryRule: LintRule = {
  id: "stack.vague-boundary-rule",
  docsPath: STACK_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The rule text on each boundary in a Stack block.",
  exclusions: [],
  suggestion: "State the concrete restriction or required interface enforced at this boundary instead of a short category label.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "stack") continue;
      const { boundaries } = readStack(block);
      boundaries.forEach((boundary, index) => {
        const wordCount = boundary.rule.trim().split(/\s+/).filter(Boolean).length;
        if (wordCount < STACK_BOUNDARY_MIN_WORDS) {
          matches.push({
            blockId: block.id,
            field: `props.boundaries[${index}].rule`,
            evidence: `${boundary.after}:${boundary.rule}`,
            message: `Boundary rule "${boundary.rule}" after "${boundary.after}" is only ${wordCount} word(s). State the concrete restriction or required interface.`,
          });
        }
      });
    }
    return matches;
  },
};

export const stackDetailLengthRule: LintRule = {
  id: "stack.detail-length",
  docsPath: STACK_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory length check for node.detail in a Stack block.",
  exclusions: [],
  suggestion: `Keep each stack node detail within ${STACK_DETAIL_MAX_CHARS} characters so it stays on one scannable line.`,
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "stack") continue;
      const walk = (nodes: readonly StackNode[], field: string) => {
        nodes.forEach((node, index) => {
          const here = `${field}[${index}]`;
          const trimmed = node.detail?.trim() ?? "";
          if (trimmed.length > STACK_DETAIL_MAX_CHARS) {
            matches.push({
              blockId: block.id,
              field: `${here}.detail`,
              evidence: `${node.name}:${trimmed.length}c`,
              message: `Detail on "${node.name}" is ${trimmed.length} characters (max ${STACK_DETAIL_MAX_CHARS}). Trim it to one line of key paths or exports.`,
            });
          }
          if (node.children) walk(node.children, `${here}.children`);
        });
      };
      walk(readStack(block).nodes, "props.nodes");
    }
    return matches;
  },
};

export const stackExtraLintRules: readonly LintRule[] = [
  stackEmptyNodesRule,
  stackBadgeFilePathRule,
  stackVagueBoundaryRule,
  stackDetailLengthRule,
];
