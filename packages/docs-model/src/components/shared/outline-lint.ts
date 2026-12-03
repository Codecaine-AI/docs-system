import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";
import type { OutlineRow } from "./outline-rows";

const BRANCH_PREFIX_RE = /^\?\s+/;
const SOURCE_PATH_LINE_RE = /^[^\s:][^:]*:(\d+)(?:-(\d+))?$/;
const DISALLOWED_SOURCE_PREFIX_RE = /^(?:\/|~\/|\.\.?\/|https?:\/\/|[a-zA-Z]:\\)/;

export const OUTLINE_COMMENT_MAX_WORDS = 18;

/** True when `source` is a repo-relative `path:line` or `path:start-end` reference with positive line numbers. */
export function isValidOutlineSource(source: string): boolean {
  const trimmed = source.trim();
  if (!trimmed || DISALLOWED_SOURCE_PREFIX_RE.test(trimmed) || trimmed.includes("\\")) {
    return false;
  }
  const match = SOURCE_PATH_LINE_RE.exec(trimmed);
  if (!match) return false;
  const pathPart = trimmed.slice(0, trimmed.lastIndexOf(":"));
  const segments = pathPart.split("/");
  if (!pathPart || segments.some((seg) => seg === "" || seg === "." || seg === "..")) return false;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : undefined;
  if (!Number.isInteger(start) || start < 1) return false;
  if (end !== undefined && (!Number.isInteger(end) || end < start)) return false;
  return true;
}

/** True when a branch row repeats the renderer's `? ` marker in its own text. */
export function hasBranchQuestionPrefix(text: string): boolean {
  return BRANCH_PREFIX_RE.test(text.trimStart());
}

export function countOutlineWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function flattenOutlineRows(
  rows: readonly OutlineRow[],
  childKey: string,
  baseField: string,
  out: { row: OutlineRow; field: string }[] = [],
): { row: OutlineRow; field: string }[] {
  rows.forEach((row, index) => {
    const field = `${baseField}[${index}]`;
    out.push({ row, field });
    if (row.children.length > 0) {
      flattenOutlineRows(row.children, childKey, `${field}.${childKey}`, out);
    }
  });
  return out;
}

export interface OutlineLintConfig {
  blockType: "call-stack" | "component-tree";
  childKey: "frames" | "nodes";
  emptyRuleId: string;
  emptyEvidence: string;
  emptyNoun: string;
  docsPath: string;
  readRows: (block: DocBlock) => OutlineRow[];
}

export function createOutlineLintRules(config: OutlineLintConfig): {
  emptyRule: LintRule;
  branchEmptyRule: LintRule;
  branchPrefixRule: LintRule;
  sourceFormatRule: LintRule;
  commentLengthRule: LintRule;
} {
  const { blockType, childKey, emptyRuleId, emptyEvidence, emptyNoun, docsPath, readRows } = config;
  const rootField = `props.${childKey}`;

  const emptyRule: LintRule = {
    id: emptyRuleId,
    docsPath,
    severity: "warning",
    enforcement: [],
    applicability: `Every ${blockType} block in a document.`,
    exclusions: [],
    suggestion: `Add at least one ${emptyNoun} row or remove the empty ${blockType} block.`,
    check({ blocks }) {
      const matches: RuleMatch[] = [];
      for (const block of blocks) {
        if (block.type !== blockType) continue;
        if (readRows(block).length === 0) {
          matches.push({
            blockId: block.id,
            field: rootField,
            evidence: emptyEvidence,
            message: `${blockType} block has no ${emptyNoun}s. Add at least one row or remove the block.`,
          });
        }
      }
      return matches;
    },
  };

  const branchEmptyRule: LintRule = {
    id: `${blockType}.branch-empty`,
    docsPath,
    severity: "warning",
    enforcement: [],
    applicability: `Every branch row in a ${blockType} block.`,
    exclusions: [],
    suggestion: `Add the nested ${emptyNoun}s that execute inside this branch, or remove the empty branch row.`,
    check({ blocks }) {
      const matches: RuleMatch[] = [];
      for (const block of blocks) {
        if (block.type !== blockType) continue;
        for (const { row, field } of flattenOutlineRows(readRows(block), childKey, rootField)) {
          if (row.kind === "branch" && row.children.length === 0) {
            matches.push({
              blockId: block.id,
              field: `${field}.${childKey}`,
              evidence: row.text,
              message: `Branch row "${row.text}" has no nested ${emptyNoun}s. Add the child rows inside the branch or remove it.`,
            });
          }
        }
      }
      return matches;
    },
  };

  const branchPrefixRule: LintRule = {
    id: `${blockType}.branch-prefix`,
    docsPath,
    severity: "warning",
    enforcement: [],
    applicability: `The text of every branch row in a ${blockType} block.`,
    exclusions: [],
    suggestion: "Write only the condition text without a leading '? '. The renderer adds the branch marker automatically.",
    check({ blocks }) {
      const matches: RuleMatch[] = [];
      for (const block of blocks) {
        if (block.type !== blockType) continue;
        for (const { row, field } of flattenOutlineRows(readRows(block), childKey, rootField)) {
          if (row.kind === "branch" && hasBranchQuestionPrefix(row.text)) {
            matches.push({
              blockId: block.id,
              field: `${field}.text`,
              evidence: row.text,
              message: `Branch row "${row.text}" starts with "? ", which duplicates the renderer's branch marker. Remove the leading "? ".`,
            });
          }
        }
      }
      return matches;
    },
  };

  const sourceFormatRule: LintRule = {
    id: `${blockType}.source-format`,
    docsPath,
    severity: "warning",
    enforcement: [],
    applicability: `The optional source field on rows in a ${blockType} block.`,
    exclusions: ["Rows with no source field"],
    suggestion: 'Write source as a repo-relative "path:line" (or "path:start-end") reference such as "packages/docs-mcp/src/tools.ts:476".',
    check({ blocks }) {
      const matches: RuleMatch[] = [];
      for (const block of blocks) {
        if (block.type !== blockType) continue;
        for (const { row, field } of flattenOutlineRows(readRows(block), childKey, rootField)) {
          if (!row.source) continue;
          if (!isValidOutlineSource(row.source)) {
            matches.push({
              blockId: block.id,
              field: `${field}.source`,
              evidence: row.source,
              message: `Source "${row.source}" is not a valid repo-relative "path:line" reference.`,
            });
          }
        }
      }
      return matches;
    },
  };

  const commentLengthRule: LintRule = {
    id: `${blockType}.comment-length`,
    docsPath,
    severity: "warning",
    enforcement: [],
    applicability: `Advisory word cap for aligned comments on rows in a ${blockType} block.`,
    exclusions: [],
    suggestion: `Shorten aligned row comments to ${OUTLINE_COMMENT_MAX_WORDS} words or fewer so the comment column stays scannable.`,
    check({ blocks }) {
      const matches: RuleMatch[] = [];
      for (const block of blocks) {
        if (block.type !== blockType) continue;
        for (const { row, field } of flattenOutlineRows(readRows(block), childKey, rootField)) {
          if (!row.comment) continue;
          const words = countOutlineWords(row.comment);
          if (words > OUTLINE_COMMENT_MAX_WORDS) {
            matches.push({
              blockId: block.id,
              field: `${field}.comment`,
              evidence: `${row.text}:${words}w`,
              message: `Row comment on "${row.text}" is ${words} words (max ${OUTLINE_COMMENT_MAX_WORDS}). Trim it to one short note.`,
            });
          }
        }
      }
      return matches;
    },
  };

  return { emptyRule, branchEmptyRule, branchPrefixRule, sourceFormatRule, commentLengthRule };
}
