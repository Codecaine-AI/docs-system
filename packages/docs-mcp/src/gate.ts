import { realpathSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { isAllowedAssetRelativePath } from "@codecaine-ai/docs-server/confine";
import type { DocDocument, Issue } from "@codecaine-ai/docs-model";
import { isBareBundleSrc } from "@codecaine-ai/docs-model/bundle-src";
import {
  callStackLintRules,
  chartLintRules,
  codeExtraLintRules,
  componentTreeExtraLintRules,
  fileExplorerLintRules,
  fileTreeLintRules,
  htmlLintRules,
  interactionSurfaceExtraLintRules,
  lintDocument,
  mediaLintRules,
  pageDensityRules,
  processOutlineExtraLintRules,
  pseudocodeExtraLintRules,
  runLintRules,
  sequenceExtraLintRules,
  stackExtraLintRules,
  stateShapeLintRules,
  structuredTableLintRules,
  workflowTreeLintRules,
  type LintFinding,
} from "@codecaine-ai/docs-model/lint";
import { styleLintsFor } from "@codecaine-ai/docs-style/rules";
import type { CodeLinkReport } from "@codecaine-ai/docs-index/codebase-docs";
import type { ComponentFinding } from "@codecaine-ai/docs-server/component-lints";
import type { TreeHealthFinding } from "@codecaine-ai/docs-server/tree-health";
import { GATED_CP4_RULE_IDS, SUPERSEDED_MODEL_RULES } from "./authoring-guide";
import {
  isGatedStyleRule,
  judgedStyleGate,
  styleGate,
  type JudgmentEngine,
  type StyleFinding,
} from "./lint-feedback";

const CP4_LINT_RULES = [
  ...pageDensityRules,
  ...structuredTableLintRules,
  ...codeExtraLintRules,
  ...stateShapeLintRules,
  ...fileTreeLintRules,
  ...fileExplorerLintRules,
  ...htmlLintRules,
  ...processOutlineExtraLintRules,
  ...interactionSurfaceExtraLintRules,
  ...sequenceExtraLintRules,
  ...pseudocodeExtraLintRules,
  ...mediaLintRules,
  ...stackExtraLintRules,
  ...callStackLintRules,
  ...componentTreeExtraLintRules,
  ...chartLintRules,
  ...workflowTreeLintRules,
];

function projectFindings(doc: DocDocument, project?: string, baseline?: DocDocument | null) {
  return runLintRules(
    doc,
    { phase: "complete", ...(baseline ? { baseline } : {}) },
    [...styleLintsFor(project), ...CP4_LINT_RULES],
  ).findings;
}

// A project can require a style rule for new text even when the generic
// model only warns on it. Apply the same policy to reads, writes and checks.
function blocksTask(match: LintFinding): boolean {
  if (!match.introduced || !GATED_CP4_RULE_IDS.has(match.ruleId)) return false;
  if (match.ruleId === "ste.filler" && /^(just|really|simply|actually)$/i.test(match.evidence)) return false;
  return match.field !== "document" || !match.evidence.startsWith("internal error: ");
}

/** A read has no task baseline. Label potential blockers without failing on inherited warnings. */
export function readLintReport(doc: DocDocument, project: string) {
  const lint = lintDocument(doc, { phase: "complete" });
  const model = lint.findings.filter(finding => !SUPERSEDED_MODEL_RULES.has(finding.ruleId));
  const findings = [...model, ...projectFindings(doc, project)].map(finding =>
    finding.severity === "warning" && (isGatedStyleRule(finding.ruleId) || blocksTask(finding))
      ? { ...finding, blocks_if_introduced: true } : finding);
  return { ...lint, findings };
}

/** Tree rules a task that created a page answers for on its folder. */
export const GATED_TREE_RULES = new Set<TreeHealthFinding["ruleId"]>([
  "tree.sibling-cap",
  "tree.dense-numbering",
]);

/** Maximum writes to a block before a persistent issue leaves the write reply. */
export const MAX_ISSUE_TRIES = 3;

/**
 * Tracks how many consecutive writes to a block left a specific `(block, check)` issue open.
 * After `MAX_ISSUE_TRIES` writes, the issue leaves write replies and moves to `docs_check.advisory`.
 */
export class TryTracker {
  private readonly counts = new Map<string, number>();

  private key(taskId: string, pageKey: string, block: string, check: string): string {
    return `${taskId}\0${pageKey}\0${block}\0${check}`;
  }

  /** Record a write and return only the blocking issues that have not exceeded the try limit. */
  filterForWrite(
    taskId: string | undefined,
    pageKey: string,
    touchedBlocks: ReadonlySet<string>,
    issues: readonly Issue[],
    preserve?: (block: string, check: string) => boolean,
  ): Issue[] {
    if (!taskId) return [...issues];
    const activeKeys = new Set<string>();
    const kept: Issue[] = [];
    for (const issue of issues) {
      const k = this.key(taskId, pageKey, issue.block, issue.check);
      activeKeys.add(k);
      const prev = this.counts.get(k) ?? 0;
      const next = prev + 1;
      this.counts.set(k, next);
      if (next <= MAX_ISSUE_TRIES) {
        kept.push(issue);
      }
    }
    // Reset counters for issues on touched blocks that are now resolved (unless preserved, e.g. incomplete Judge call).
    const prefix = `${taskId}\0${pageKey}\0`;
    for (const k of this.counts.keys()) {
      if (!k.startsWith(prefix) || activeKeys.has(k)) continue;
      const rest = k.slice(prefix.length);
      const sepIdx = rest.indexOf("\0");
      const block = sepIdx >= 0 ? rest.slice(0, sepIdx) : rest;
      const check = sepIdx >= 0 ? rest.slice(sepIdx + 1) : "";
      if ((touchedBlocks.size === 0 || touchedBlocks.has(block)) && !preserve?.(block, check)) {
        this.counts.delete(k);
      }
    }
    return kept;
  }

  /** True when `(block, check)` has exceeded `MAX_ISSUE_TRIES` for this task and page. */
  isSuppressed(taskId: string | undefined, pageKey: string, block: string, check: string): boolean {
    if (!taskId) return false;
    return (this.counts.get(this.key(taskId, pageKey, block, check)) ?? 0) > MAX_ISSUE_TRIES;
  }
}

export function ruleMatchToIssue(match: LintFinding, fallbackBlock: string): Issue {
  return {
    check: match.ruleId,
    block: match.blockId ?? fallbackBlock,
    problem: match.message,
  };
}

export function styleFindingToIssue(finding: StyleFinding, fallbackBlock: string): Issue {
  return {
    check: finding.rule,
    block: finding.block ?? fallbackBlock,
    problem: finding.problem,
  };
}

export function componentFindingToIssue(finding: ComponentFinding, blockId: string): Issue {
  return {
    check: finding.rule,
    block: blockId,
    problem: finding.problem,
  };
}

export function treeHealthFindingToIssue(finding: TreeHealthFinding): Issue {
  return {
    check: finding.ruleId,
    block: finding.path || "root",
    problem: finding.message,
  };
}

export function codeLinkReportToIssues(report: CodeLinkReport | undefined): Issue[] {
  if (!report?.missing.length) return [];
  return report.missing.map((link) => ({
    check: "code-links.missing",
    block: link.blockId,
    problem: `Code link target not found on default branch: ${link.path}`,
  }));
}

/** Deduplicate issues by (check, block) so each rule has one owner per block. */
/**
 * One issue per check and block. When a check fails on several fields of one
 * block, the issue's problem names each distinct problem, in order, so an
 * agent fixes them all in one write instead of finding them one at a time.
 */
export function dedupeIssues(issues: readonly Issue[]): Issue[] {
  const byKey = new Map<string, { issue: Issue; problems: string[] }>();
  for (const issue of issues) {
    const key = `${issue.check}\0${issue.block}`;
    const entry = byKey.get(key);
    if (!entry) byKey.set(key, { issue, problems: [issue.problem] });
    else if (!entry.problems.includes(issue.problem)) entry.problems.push(issue.problem);
  }
  return [...byKey.values()].map(({ issue, problems }) => (problems.length === 1 ? issue : { ...issue, problem: problems.join(" ") }));
}

export interface WriteGateInput {
  project?: string;
  doc: DocDocument;
  pageKey: string;
  taskId?: string;
  /** undefined when task expired or no taskId (fail-open: no gating). null when task created the page. */
  taskBaseline: DocDocument | null | undefined;
  touchedBlocks: ReadonlySet<string>;
  docsRoot?: string;
  bundlePath?: string;
  codeLinks?: CodeLinkReport;
  treeFindings?: readonly TreeHealthFinding[];
  judgmentEngine?: JudgmentEngine;
  tryTracker?: TryTracker;
}

/**
 * Run the Rules routing table on a document write.
 * Fail-open when taskBaseline is undefined (expired task or untasked call).
 */
export async function runWriteGate(input: WriteGateInput): Promise<{ blocking: Issue[] }> {
  const { doc, pageKey, taskId, taskBaseline, touchedBlocks, docsRoot, bundlePath, codeLinks, treeFindings, judgmentEngine, tryTracker } = input;
  const rawBlocking: Issue[] = [];

  // Fail-open with no gating when a task expires (taskBaseline === undefined).
  if (taskBaseline !== undefined) {
    const lint = lintDocument(doc, { phase: "complete", ...(taskBaseline ? { baseline: taskBaseline } : {}) });
    for (const match of lint.blocking) {
      if (SUPERSEDED_MODEL_RULES.has(match.ruleId)) continue;
      const issue = ruleMatchToIssue(match, pageKey);
      if (touchedBlocks.size === 0 || !match.blockId || touchedBlocks.has(match.blockId)) {
        rawBlocking.push(issue);
      }
    }
    for (const finding of styleGate(lint)) {
      if (SUPERSEDED_MODEL_RULES.has(finding.rule)) continue;
      const issue = styleFindingToIssue(finding, pageKey);
      if (touchedBlocks.size === 0 || !finding.block || touchedBlocks.has(finding.block)) {
        rawBlocking.push(issue);
      }
    }
    // Run BAML-free STE rules from @codecaine-ai/docs-style/rules + page density rules (one owner per rule).
    for (const match of projectFindings(doc, input.project, taskBaseline)) {
      if (!blocksTask(match)) continue;
      const issue = ruleMatchToIssue(match, pageKey);
      if (touchedBlocks.size === 0 || !match.blockId || touchedBlocks.has(match.blockId)) {
        rawBlocking.push(issue);
      }
    }
    if (docsRoot !== undefined) {
      const mediaDisk = checkMediaAssetsOnDisk(doc, docsRoot, bundlePath ?? "", taskBaseline);
      for (const issue of mediaDisk.blocking) {
        if (touchedBlocks.size === 0 || touchedBlocks.has(issue.block)) {
          rawBlocking.push(issue);
        }
      }
    }
    if (judgmentEngine) {
      const judged = await judgedStyleGate({ engine: judgmentEngine, baseline: taskBaseline, doc });
      if (judged.available) {
        for (const finding of judged.gate) {
          const issue = styleFindingToIssue(finding, pageKey);
          if (touchedBlocks.size === 0 || !finding.block || touchedBlocks.has(finding.block)) {
            rawBlocking.push(issue);
          }
        }
      }
    }
  }

  for (const issue of codeLinkReportToIssues(codeLinks)) {
    if (touchedBlocks.size === 0 || touchedBlocks.has(issue.block)) {
      rawBlocking.push(issue);
    }
  }

  for (const finding of treeFindings ?? []) {
    if (GATED_TREE_RULES.has(finding.ruleId)) {
      rawBlocking.push(treeHealthFindingToIssue(finding));
    }
  }

  const deduped = dedupeIssues(rawBlocking);
  const blocking = tryTracker
    ? tryTracker.filterForWrite(taskId, pageKey, touchedBlocks, deduped)
    : deduped;
  return { blocking };
}

/**
 * Run the cp4 BAML-free STE rules and page-density rules for `docs_check`.
 * Splits gated introduced findings into `blocking` and ungated/pre-existing findings into `advisory`.
 */
export function runCp4CheckRules(
  doc: DocDocument,
  taskBaseline: DocDocument | null | undefined,
  pageKey: string,
  project?: string,
): { blocking: Issue[]; advisory: Issue[] } {
  const blocking: Issue[] = [];
  const advisory: Issue[] = [];
  for (const match of projectFindings(doc, project, taskBaseline)) {
    const issue = ruleMatchToIssue(match, pageKey);
    if (taskBaseline !== undefined && blocksTask(match)) {
      blocking.push(issue);
    } else {
      advisory.push(issue);
    }
  }
  return { blocking: dedupeIssues(blocking), advisory: dedupeIssues(advisory) };
}

type MediaAssetRef = { blockId: string; blockType: string; field: string; src: string };

function isLocalBundleMediaPath(src: string): boolean {
  return src.startsWith("./") || isBareBundleSrc(src);
}

function extractBundleMediaRefs(doc: DocDocument): MediaAssetRef[] {
  const refs: MediaAssetRef[] = [];
  for (const block of Object.values(doc.blocks)) {
    if (block.type === "image" || block.type === "video") {
      const src = typeof block.props.src === "string" ? block.props.src.trim() : "";
      if (isLocalBundleMediaPath(src)) refs.push({ blockId: block.id, blockType: block.type, field: "props.src", src });
    } else if (block.type === "image-grid" && Array.isArray(block.props.images)) {
      block.props.images.forEach((raw: unknown, index: number) => {
        if (!raw || typeof raw !== "object") return;
        const src = typeof (raw as { src?: unknown }).src === "string" ? (raw as { src: string }).src.trim() : "";
        if (isLocalBundleMediaPath(src)) {
          refs.push({ blockId: block.id, blockType: "image-grid", field: `props.images[${index}].src`, src });
        }
      });
    } else if (block.type === "app-embed") {
      const poster = typeof block.props.poster === "string" ? block.props.poster.trim() : "";
      if (isLocalBundleMediaPath(poster)) {
        refs.push({ blockId: block.id, blockType: "app-embed", field: "props.poster", src: poster });
      }
    }
  }
  return refs;
}

/**
 * Checks bundle-relative (`./...` and bare `assets/...`) media assets on disk against `docsRoot` + `bundlePath`.
 * Reuses `isAllowedAssetRelativePath` (matching the HTTP asset serving policy), verifies regular file status
 * via `statSync().isFile()` and symlink confinement via `realpathSync`, and matches unchanged block references
 * by exact `(blockId, blockType, field, src)` before any fallback match across block IDs.
 */
export function checkMediaAssetsOnDisk(
  doc: DocDocument,
  docsRoot: string,
  bundlePath: string,
  taskBaseline: DocDocument | null | undefined,
): { blocking: Issue[]; advisory: Issue[] } {
  const rootAbs = resolve(docsRoot);
  let rootReal = rootAbs;
  try { rootReal = realpathSync(rootAbs); } catch { /* non-existent root handled below */ }
  const bundleDir = bundlePath ? resolve(rootAbs, bundlePath) : rootAbs;

  const exactBaselineCounts = new Map<string, number>();
  const fallbackBaselineCounts = new Map<string, number>();
  if (taskBaseline) {
    for (const ref of extractBundleMediaRefs(taskBaseline)) {
      const exactKey = `${ref.blockId}\0${ref.blockType}\0${ref.field}\0${ref.src}`;
      const fallbackKey = `${ref.blockType}\0${ref.src}`;
      exactBaselineCounts.set(exactKey, (exactBaselineCounts.get(exactKey) ?? 0) + 1);
      fallbackBaselineCounts.set(fallbackKey, (fallbackBaselineCounts.get(fallbackKey) ?? 0) + 1);
    }
  }

  const broken: Array<{ ref: MediaAssetRef; problem: string }> = [];
  for (const ref of extractBundleMediaRefs(doc)) {
    // Do not strip ? or # query/hash suffixes: the asset route encodes the full path verbatim,
    // so ./a.png?v=2 404s on the viewer and must fail here too.
    const rel = ref.src.startsWith("./") ? ref.src.slice(2) : ref.src;
    const targetAbs = resolve(bundleDir, rel);
    const lexConfined = targetAbs === rootAbs || targetAbs.startsWith(`${rootAbs}${sep}`);
    const allowedPolicy = isAllowedAssetRelativePath(ref.src);
    let validFile = false;
    let escapedSymlink = false;
    if (lexConfined && allowedPolicy) {
      try {
        const targetReal = realpathSync(targetAbs);
        if (targetReal === rootReal || targetReal.startsWith(`${rootReal}${sep}`)) {
          validFile = statSync(targetReal).isFile();
        } else {
          escapedSymlink = true;
        }
      } catch {
        validFile = false;
      }
    }
    if (validFile) continue;

    const problem =
      !lexConfined || escapedSymlink
        ? `Media asset "${ref.src}" (${ref.field}) escapes the docs root.`
        : !allowedPolicy
          ? `Media asset "${ref.src}" (${ref.field}) is outside the served assets folders (assets/images/, assets/videos/, or assets/attachments/). Upload it with docs_asset_upload.`
          : `Media asset "${ref.src}" (${ref.field}) does not exist as a file on disk. Upload it with docs_asset_upload before referencing it.`;
    broken.push({ ref, problem });
  }

  // Pass 1: claim exact (blockId, blockType, field, src) matches so untouched legacy blocks keep their own baseline credit.
  const matchedLegacy = new Array<boolean>(broken.length).fill(false);
  if (taskBaseline !== undefined && taskBaseline !== null) {
    for (let i = 0; i < broken.length; i++) {
      const { ref } = broken[i]!;
      const exactKey = `${ref.blockId}\0${ref.blockType}\0${ref.field}\0${ref.src}`;
      const exactCount = exactBaselineCounts.get(exactKey) ?? 0;
      if (exactCount > 0) {
        matchedLegacy[i] = true;
        exactBaselineCounts.set(exactKey, exactCount - 1);
        const fallbackKey = `${ref.blockType}\0${ref.src}`;
        const fbCount = fallbackBaselineCounts.get(fallbackKey) ?? 0;
        if (fbCount > 0) fallbackBaselineCounts.set(fallbackKey, fbCount - 1);
      }
    }
    // Pass 2: fallback match across regenerated block IDs using only unclaimed baseline credits.
    for (let i = 0; i < broken.length; i++) {
      if (matchedLegacy[i]) continue;
      const { ref } = broken[i]!;
      const fallbackKey = `${ref.blockType}\0${ref.src}`;
      const fbCount = fallbackBaselineCounts.get(fallbackKey) ?? 0;
      if (fbCount > 0) {
        matchedLegacy[i] = true;
        fallbackBaselineCounts.set(fallbackKey, fbCount - 1);
      }
    }
  }

  const blocking: Issue[] = [];
  const advisory: Issue[] = [];
  for (let i = 0; i < broken.length; i++) {
    const { ref, problem } = broken[i]!;
    const issue: Issue = {
      check: "media.asset-missing",
      block: ref.blockId,
      problem,
    };
    if (taskBaseline !== undefined && !matchedLegacy[i]) {
      blocking.push(issue);
    } else {
      advisory.push(issue);
    }
  }
  return { blocking: dedupeIssues(blocking), advisory: dedupeIssues(advisory) };
}
