import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";
import { proseText } from "../../writing/prose";
import { titleCaseViolations, toTitleCase } from "../../writing/title-case";

const DOCS_PATH = "10-system-design/40-block-vocabulary/50-flow-and-diagrams/40-workflow-tree";
export const WORKFLOW_TREE_TITLE_MIN_WORDS = 3;
export const WORKFLOW_TREE_TITLE_MAX_WORDS = 7;
export const WORKFLOW_TREE_MAX_POINTS = 5;

interface StoredNode {
  index: number;
  id: string;
  title: string;
  parents: string[];
  points: { index: number; text: string }[];
}

/**
 * Well-formed nodes with their index in the stored props, so a skipped
 * malformed entry never shifts a field path. Malformed state belongs to the
 * component schema validator.
 */
function storedNodes(block: DocBlock): StoredNode[] {
  const raw = block.props.nodes;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item, index): StoredNode[] => {
    if (!item || typeof item !== "object" || typeof item.title !== "string") return [];
    const points = Array.isArray(item.points)
      ? item.points.flatMap((text: unknown, p: number) => (typeof text === "string" ? [{ index: p, text }] : []))
      : [];
    const parents = Array.isArray(item.parents) ? item.parents.filter((p: unknown) => typeof p === "string") : [];
    return [{ index, id: typeof item.id === "string" ? item.id : "", title: item.title, parents, points }];
  });
}

function eachNode(blocks: readonly DocBlock[], visit: (block: DocBlock, node: StoredNode, all: StoredNode[]) => RuleMatch[]): RuleMatch[] {
  return blocks.flatMap((block) => {
    if (block.type !== "workflow-tree") return [];
    const nodes = storedNodes(block);
    return nodes.flatMap((node) => visit(block, node, nodes));
  });
}

/**
 * Words that break Title Case. A "Label: Rest" title checks each side of the
 * first colon as its own title, so the word after the colon must be capitalized.
 */
export function workflowTreeTitleCaseViolations(text: string): string[] {
  const masked = proseText(text);
  const colon = masked.indexOf(": ");
  const parts = colon < 0 ? [masked] : [masked.slice(0, colon), masked.slice(colon + 2)];
  return parts.flatMap((part) => titleCaseViolations(part, { skipIdentifiers: true }));
}

function titleCaseFix(text: string): string {
  const colon = text.indexOf(": ");
  const fix = (part: string) => toTitleCase(part, { skipIdentifiers: true });
  return colon < 0 ? fix(text) : `${fix(text.slice(0, colon))}: ${fix(text.slice(colon + 2))}`;
}

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

const HASH_RE = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/i;
const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/;
const MONTH_DAY_RE =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?\b/i;

/** True for a slash path or branch ref such as `feat/rows`, `origin/main` or `/tmp`; "A/B" and "Read/Write" pass. */
function isSlashRef(token: string): boolean {
  if (!token.includes("/")) return false;
  if (/^(?:\/|~\/|\.\.?\/)/.test(token) || (token.match(/\//g) ?? []).length >= 2) return true;
  return token.split("/").some((segment) => /^[a-z0-9._-]*[a-z][a-z0-9._-]*$/.test(segment));
}

/** What makes a title not plain, or undefined when it is plain. */
export function workflowTreeTitleRef(title: string): string | undefined {
  const hash = title.match(HASH_RE);
  if (hash) return `commit hash "${hash[0]}"`;
  const date = title.match(ISO_DATE_RE) ?? title.match(MONTH_DAY_RE);
  if (date) return `date "${date[0]}"`;
  const ref = title
    .split(/\s+/)
    .map((token) => token.replace(/^[`"'(]+|[`"'),.:;]+$/g, ""))
    .find(isSlashRef);
  if (ref) return `path or branch ref "${ref}"`;
  return undefined;
}

export const workflowTreeTitleCaseRule: LintRule = {
  id: "workflow-tree.title-case",
  docsPath: DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The title of each node in a Workflow Tree block.",
  exclusions: [
    "Backtick code spans, acronyms, numbers such as \"Fork Into 3 Directions\" and code-looking words, which workflow-tree.title-plain owns",
    "Minor words such as \"of\" and \"the\" unless first or last on their side of a \"Label: Rest\" colon",
  ],
  suggestion: "Write the title in Title Case. In a \"Label: Rest\" title, capitalize the first word after the colon too.",
  check({ blocks }) {
    return eachNode(blocks, (block, node) => {
      const words = workflowTreeTitleCaseViolations(node.title);
      if (!words.length) return [];
      return [{
        blockId: block.id,
        field: `props.nodes[${node.index}].title`,
        message: `Node title is not in Title Case: ${words.join(", ")}.`,
        evidence: node.title,
        suggestion: `Use "${titleCaseFix(node.title)}".`,
      }];
    });
  },
};

export const workflowTreeTitleLengthRule: LintRule = {
  id: "workflow-tree.title-length",
  docsPath: DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The title of each node in a Workflow Tree block.",
  exclusions: [],
  suggestion: `Give each title ${WORKFLOW_TREE_TITLE_MIN_WORDS} to ${WORKFLOW_TREE_TITLE_MAX_WORDS} words that say what happened at that step. Move detail into the points.`,
  check({ blocks }) {
    return eachNode(blocks, (block, node) => {
      const words = wordCount(node.title);
      if (words >= WORKFLOW_TREE_TITLE_MIN_WORDS && words <= WORKFLOW_TREE_TITLE_MAX_WORDS) return [];
      return [{
        blockId: block.id,
        field: `props.nodes[${node.index}].title`,
        message: `Node title has ${words} words. Use ${WORKFLOW_TREE_TITLE_MIN_WORDS} to ${WORKFLOW_TREE_TITLE_MAX_WORDS}.`,
        evidence: node.title,
      }];
    });
  },
};

export const workflowTreeTitlePlainRule: LintRule = {
  id: "workflow-tree.title-plain",
  docsPath: DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The title of each node in a Workflow Tree block.",
  exclusions: ["Slash pairs of capitalized words such as \"A/B\" or \"Read/Write\""],
  suggestion: "Remove commit hashes, dates, slash paths and branch refs from the title. Put a ref the reader needs in a point.",
  check({ blocks }) {
    return eachNode(blocks, (block, node) => {
      const found = workflowTreeTitleRef(node.title);
      if (!found) return [];
      return [{
        blockId: block.id,
        field: `props.nodes[${node.index}].title`,
        message: `Node title holds a ${found}. A title says what happened, without refs.`,
        evidence: node.title,
      }];
    });
  },
};

export const workflowTreePointCountRule: LintRule = {
  id: "workflow-tree.point-count",
  docsPath: DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The points of each node in a Workflow Tree block.",
  exclusions: [],
  suggestion: `Keep ${WORKFLOW_TREE_MAX_POINTS} points or fewer per node: one fact each, the summary first. Split a long step into more nodes.`,
  check({ blocks }) {
    return eachNode(blocks, (block, node) => {
      if (node.points.length <= WORKFLOW_TREE_MAX_POINTS) return [];
      return [{
        blockId: block.id,
        field: `props.nodes[${node.index}].points`,
        message: `Node "${node.title}" has ${node.points.length} points (max ${WORKFLOW_TREE_MAX_POINTS}).`,
        evidence: `${node.points.length} points`,
      }];
    });
  },
};

export const workflowTreePointTitleCaseRule: LintRule = {
  id: "workflow-tree.point-title-case",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for the points of each node in a Workflow Tree block.",
  exclusions: ["Backtick code spans, acronyms and numbers"],
  suggestion: "Write each point in Title Case, like the node titles.",
  check({ blocks }) {
    return eachNode(blocks, (block, node) =>
      node.points.flatMap(({ index, text }): RuleMatch[] => {
        const words = workflowTreeTitleCaseViolations(text);
        if (!words.length) return [];
        return [{
          blockId: block.id,
          field: `props.nodes[${node.index}].points[${index}]`,
          message: `Point is not in Title Case: ${words.join(", ")}.`,
          evidence: text,
          suggestion: `Use "${titleCaseFix(text)}".`,
        }];
      }));
  },
};

const normalize = (text: string) => text.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ").toLocaleLowerCase();

export const workflowTreePointRepeatsRule: LintRule = {
  id: "workflow-tree.point-repeats",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for the points of each node in a Workflow Tree block.",
  exclusions: ["Case, spacing and a trailing period do not make a point different"],
  suggestion: "Give each point a fact that the title and the parent nodes' points do not state, or remove it.",
  check({ blocks }) {
    return eachNode(blocks, (block, node, all) => {
      const byId = new Map(all.map((other) => [other.id, other] as const));
      const parentPoints = new Set(
        node.parents.flatMap((parent) => (byId.get(parent)?.points ?? []).map((point) => normalize(point.text))),
      );
      const title = normalize(node.title);
      return node.points.flatMap(({ index, text }): RuleMatch[] => {
        const key = normalize(text);
        const what = key === title ? "the node title" : parentPoints.has(key) ? "a point of a parent node" : undefined;
        if (!what) return [];
        return [{
          blockId: block.id,
          field: `props.nodes[${node.index}].points[${index}]`,
          message: `Point "${text}" repeats ${what}.`,
          evidence: text,
        }];
      });
    });
  },
};

/** Workflow Tree rules gated (errors) or advised (warnings) through docs-mcp. */
export const workflowTreeLintRules: readonly LintRule[] = [
  workflowTreeTitleCaseRule,
  workflowTreeTitleLengthRule,
  workflowTreeTitlePlainRule,
  workflowTreePointCountRule,
  workflowTreePointTitleCaseRule,
  workflowTreePointRepeatsRule,
];
