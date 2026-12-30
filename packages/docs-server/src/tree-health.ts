import type { DocDocument } from "@codecaine-ai/docs-model";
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

const INDEX_WORDS = 80;

function indexOnly(doc: DocDocument): boolean {
  let words = 0;
  const pending = [doc.root];
  const seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    const block = doc.blocks[id];
    if (!block || seen.has(id)) continue;
    seen.add(id);
    switch (block.type) {
      case "code":
      case "pseudocode":
        continue;
      case "divider":
      case "paragraph":
      case "heading":
      case "list-item":
      case "callout": {
        const spans = block.text ?? [];
        // A row of navigation links does not answer the parent's question.
        if (spans.some((s) => !s.attributes?.link && !s.attributes?.reference && !s.attributes?.code && /[\p{L}\p{N}]/u.test(s.insert))) {
          const text = spans.map((s) => s.attributes?.code ? " " : s.insert).join("");
          words += text.match(/\S+/g)?.length ?? 0;
          if (words >= INDEX_WORDS) return false;
        }
        pending.push(...block.children);
        break;
      }
      default:
        // Structured blocks, diagrams and media give the parent a visual.
        return false;
    }
  }
  return true;
}

function singleChildFinding(path: string, chain: boolean): TreeHealthFinding {
  return {
    ruleId: "tree.single-child", severity: "warning", path, count: 1, docsPath: STRUCTURE_DOC,
    message: chain
      ? `${where(path)} starts a chain of single children.`
      : `${where(path)} has one child, fewer than ${INDEX_WORDS} reader words and no visual.`,
    suggestion: "Keep a child that answers a different question. Merge levels that only point to the next page.",
  };
}

function containerFindings(path: string, children: readonly DocsTreeNode[], inspect?: (path: string) => void): TreeHealthFinding[] {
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

  const segments = path.split("/");
  if (count === 1 && NUMBERED.test(segments.at(-1)!)) {
    const grandchildren = kids[0]!.children?.filter((node) => node.kind !== "file") ?? [];
    if (grandchildren.length === 1 && NUMBERED.test(grandchildren[0]!.name)) {
      findings.push(singleChildFinding(path, true));
    } else {
      inspect?.(path);
    }
  }

  // Knowledge hosts each project under areas/.../<project>/docs/.
  const local = segments.slice(segments.lastIndexOf("docs") + 1);
  const depth = local.length;
  if (depth >= TREE_MAX_DEPTH && local.every((segment) => NUMBERED.test(segment))) {
    findings.push({
      ruleId: "tree.max-depth", severity: "warning", path, count: depth + 1, cap: TREE_MAX_DEPTH, docsPath: STRUCTURE_DOC,
      message: `${where(path)} puts its children at depth ${depth + 1}. The recommended maximum is ${TREE_MAX_DEPTH}.`,
      suggestion: "Flatten this branch: merge thin levels or move the subtree higher.",
    });
  }
  return findings;
}

function scanTree(tree: readonly DocsTreeNode[], inspect?: (path: string) => void): TreeHealthReport {
  const findings = containerFindings("", tree);
  const visit = (nodes: readonly DocsTreeNode[]) => {
    for (const node of nodes) {
      if (!node.children?.length) continue;
      findings.push(...containerFindings(node.path, node.children, node.kind === "bundle" ? inspect : undefined));
      visit(node.children);
    }
  };
  visit(tree);
  return { ok: findings.length === 0, findings };
}

export function checkTreeHealth(tree: readonly DocsTreeNode[]): TreeHealthReport {
  return scanTree(tree);
}

/** Read only single-child parents in scope. A tree alone cannot tell whether a page is an index. */
export async function checkTreeHealthWithPages(
  tree: readonly DocsTreeNode[],
  read: (path: string) => Promise<DocDocument | null | undefined>,
  paths?: Iterable<string>,
): Promise<TreeHealthReport> {
  const wanted = paths && new Set([...paths].map(normalizeContainer));
  const candidates: string[] = [];
  const report = scanTree(tree, (path) => {
    if (!wanted || wanted.has(path)) candidates.push(path);
  });
  const findings = report.findings.filter((finding) => !wanted || wanted.has(finding.path));
  // Bound concurrent bundle reads even for a whole Knowledge tree.
  for (let i = 0; i < candidates.length; i += 16) {
    const batch = candidates.slice(i, i + 16);
    const docs = await Promise.all(batch.map(read));
    docs.forEach((doc, j) => {
      if (doc && indexOnly(doc)) findings.push(singleChildFinding(batch[j]!, false));
    });
  }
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
