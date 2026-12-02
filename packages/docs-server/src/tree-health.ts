import type { DocsTreeNode } from "./docs-tree";

/**
 * Live tree-health rules for curated numbered folders: the doc standards'
 * structure and numbering rules, checked against the tree the store walks.
 *
 * Pure: it reads only the tree it is given. A container counts only when every
 * child page or folder carries a two-digit prefix, so unnumbered or mixed
 * host-managed folders (areas/, projects/, sessions/) are never reported.
 */

export const TREE_SIBLING_CAP = 9;
export const TREE_MAX_DEPTH = 4;

export type TreeHealthRuleId = "tree.sibling-cap" | "tree.dense-numbering" | "tree.single-child" | "tree.max-depth";

export type TreeHealthFinding = {
  ruleId: TreeHealthRuleId;
  severity: "warning";
  /** The container folder the finding is on; "" is the corpus root. */
  path: string;
  count: number;
  cap?: number;
  message: string;
  suggestion: string;
  /** The doc standard that states the rule. */
  docsPath: string;
  /** Set by docs_check when the caller's task made this finding. */
  introduced?: boolean;
};

export type TreeHealthReport = { ok: boolean; findings: TreeHealthFinding[] };

const NUMBERED = /^(\d{2,3})-/;
const TWO_DIGIT = /^\d{2}-/;
const NUMBERING_DOC = "10-system-design/10-doc-standards/20-numbering";
const STRUCTURE_DOC = "10-system-design/10-doc-standards/10-structure";

function where(path: string): string {
  return path === "" ? "The corpus root" : `"${path}"`;
}

function containerFindings(path: string, depth: number, children: readonly DocsTreeNode[]): TreeHealthFinding[] {
  const kids = children.filter((child) => child.kind === "bundle" || child.kind === "dir");
  if (kids.length === 0 || !kids.some((kid) => TWO_DIGIT.test(kid.name)) || !kids.every((kid) => NUMBERED.test(kid.name))) return [];
  const count = kids.length;
  const findings: TreeHealthFinding[] = [];

  if (count > TREE_SIBLING_CAP) {
    findings.push({
      ruleId: "tree.sibling-cap", severity: "warning", path, count, cap: TREE_SIBLING_CAP, docsPath: NUMBERING_DOC,
      message: `${where(path)} holds ${count} numbered siblings. The cap is ${TREE_SIBLING_CAP}.`,
      suggestion: "Group related siblings into sub-bundles so the folder holds 9 or fewer.",
    });
  }

  const prefixes = kids.map((kid) => Number(kid.name.match(NUMBERED)![1])).sort((a, b) => a - b);
  let stepOnePairs = 0;
  for (let i = 0; i + 1 < prefixes.length; i++) {
    const [a, b] = [prefixes[i]!, prefixes[i + 1]!];
    if (a === 98 && b === 99) continue;
    if (b - a === 1) stepOnePairs++;
  }
  if (stepOnePairs >= 2) {
    findings.push({
      ruleId: "tree.dense-numbering", severity: "warning", path, count, docsPath: NUMBERING_DOC,
      message: `${where(path)} packs ${stepOnePairs} adjacent prefixes one step apart (${prefixes.map((p) => String(p).padStart(2, "0")).join(", ")}).`,
      suggestion: "Renumber the siblings in steps of 10 (10, 20, 30) so a new page can slot in between.",
    });
  }

  const basename = path.split("/").at(-1) ?? "";
  if (path !== "" && count === 1 && NUMBERED.test(basename)) {
    findings.push({
      ruleId: "tree.single-child", severity: "warning", path, count, docsPath: STRUCTURE_DOC,
      message: `${where(path)} holds only one child page.`,
      suggestion: "Fold the single child into its parent, or add its siblings so the section earns its folder.",
    });
  }

  if (depth >= TREE_MAX_DEPTH && path.split("/").every((segment) => NUMBERED.test(segment))) {
    findings.push({
      ruleId: "tree.max-depth", severity: "warning", path, count: depth + 1, cap: TREE_MAX_DEPTH, docsPath: STRUCTURE_DOC,
      message: `${where(path)} puts its children at depth ${depth + 1}. The cap is ${TREE_MAX_DEPTH}.`,
      suggestion: "Flatten this branch: merge thin levels or move the subtree higher.",
    });
  }
  return findings;
}

export function checkTreeHealth(tree: readonly DocsTreeNode[]): TreeHealthReport {
  const findings = containerFindings("", 0, tree);
  const visit = (nodes: readonly DocsTreeNode[]) => {
    for (const node of nodes) {
      if (!node.children?.length) continue;
      findings.push(...containerFindings(node.path, node.path.split("/").length, node.children));
      visit(node.children);
    }
  };
  visit(tree);
  return { ok: findings.length === 0, findings };
}

function normalizeContainer(path: string): string {
  return path.split("/").filter((segment) => segment !== "" && segment !== ".").join("/");
}

/** Findings on the given container folders only ("" is the corpus root). */
export function treeHealthForPaths(tree: readonly DocsTreeNode[], paths: Iterable<string>): TreeHealthReport {
  const wanted = new Set([...paths].map(normalizeContainer));
  const findings = checkTreeHealth(tree).findings.filter((finding) => wanted.has(finding.path));
  return { ok: findings.length === 0, findings };
}

/** The folder that holds a bundle: "" for a top-level bundle. */
export function parentBundlePath(bundlePath: string): string {
  const segments = normalizeContainer(bundlePath).split("/").filter(Boolean);
  return segments.slice(0, -1).join("/");
}
