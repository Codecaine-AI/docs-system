// bun scripts/arena/check.ts <source bundle dir> <candidate bundle dir>
import { resolve } from "node:path";
import { Effect, Schema } from "effect";
import type { DocBlock, DocDocument, Issue } from "@codecaine-ai/docs-model";
import { lintDocument } from "@codecaine-ai/docs-model/lint";
import { orderedBlocks } from "@codecaine-ai/docs-model/lint/engine";
import { canvas_get, sequence_get } from "@codecaine-ai/docs-server/agent-tools";
import { loadDocBundle } from "@codecaine-ai/docs-server/bundle";
import {
  canvasFindings, installedSequenceLinter, sequenceLintFindings, sequenceStructuralFindings,
} from "@codecaine-ai/docs-server/component-lints";
import { SUPERSEDED_MODEL_RULES } from "../../packages/docs-mcp/src/authoring-guide";
import { dedupeIssues, ruleMatchToIssue, runCp4CheckRules } from "../../packages/docs-mcp/src/gate";
import { isGatedStyleRule } from "../../packages/docs-mcp/src/lint-feedback";
import { checkStateProps } from "../../packages/docs-model/src/components/validate";
import { readDocAsset } from "../../packages/docs-server/src/assets";
import { extractManagedRefs } from "../../packages/docs-server/src/managed-refs";
import { io, runScript } from "../lib/script-failure";

type Finding = Issue & { severity: "unreadable" | "blocking" | "advisory" };

function unreadable(check: string, block: string, problem: string): Finding {
  return { check, block, problem, severity: "unreadable" };
}

// Use the source for the same style waivers as docs_check. A missing file
// still makes a draft unreadable even when the source used the same path.
function lint(doc: DocDocument, baseline: DocDocument): Finding[] {
  const { blocking, advisory } = runCp4CheckRules(doc, baseline, doc.root);
  const hard = new Set(lintDocument(doc, { phase: "complete" }).blocking.map(match => match.ruleId));
  for (const match of lintDocument(doc, { phase: "complete", baseline }).findings) {
    if (SUPERSEDED_MODEL_RULES.has(match.ruleId)) continue;
    const gated = hard.has(match.ruleId) || (match.introduced && isGatedStyleRule(match.ruleId));
    const target = gated ? blocking : advisory;
    target.push(ruleMatchToIssue(match, doc.root));
  }
  return [
    ...dedupeIssues(blocking).map(issue => ({ ...issue, severity: "blocking" as const })),
    ...dedupeIssues(advisory).map(issue => ({ ...issue, severity: "advisory" as const })),
  ];
}

async function checkAssets(root: string, block: DocBlock, file: string, data: unknown): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const ref of extractManagedRefs(file, data, root)) {
    if (ref.form !== "asset") continue;
    // Ordinary links can point to other pages. Only check links into assets.
    const link = ref.key === "link" || ref.key === "href" || ref.key === "url";
    if (link && !/(^|\/)assets\//.test(ref.rooted)) continue;
    const asset = await readDocAsset(root, link ? ref.rooted : ref.raw);
    if (!asset.ok) findings.push(unreadable("media.asset-missing", block.id, asset.detail));
  }
  return findings;
}

async function checkBlock(root: string, block: DocBlock): Promise<Finding[]> {
  const { id, type, props } = block;
  const issues = checkStateProps(type, props);
  if (issues.length) {
    return issues.map(issue => unreadable("block.schema", id, `${issue.path}: ${issue.message}`));
  }
  if (type !== "canvas" && type !== "sequence") {
    if (type === "image-grid" && Array.isArray(props.images) && !props.images.length) {
      return [unreadable("media.image-grid-empty", id, "Image grid has no images.")];
    }
    return checkAssets(root, block, "./doc.json", { blocks: [block] });
  }

  const src = props.src;
  if (typeof src !== "string" || !src.trim()) {
    return [unreadable(`${type}.unreadable`, id, `Missing ${type} sidecar path.`)];
  }
  const loaded = type === "canvas" ? await canvas_get(root, src) : await sequence_get(root, src);
  if (!loaded.ok) return [unreadable(`${type}.unreadable`, id, loaded.detail)];

  const isCanvas = "canvas" in loaded;
  const findings = await checkAssets(root, block, src, isCanvas ? loaded.canvas : loaded.sequence);
  const diagnostics = isCanvas
    ? canvasFindings(loaded.canvas, { finishing: true })
    : [...sequenceStructuralFindings(loaded.sequence), ...sequenceLintFindings(loaded.sequence, installedSequenceLinter)];
  for (const { rule, severity, problem } of diagnostics) {
    const issue = { check: rule, block: id, problem };
    if (severity === "error") {
      findings.push({ ...issue, severity: rule === "sequence.style-override" ? "blocking" : "unreadable" });
    } else {
      findings.push({ ...issue, severity: "advisory" });
    }
  }
  return findings;
}

function missingContent(doc: DocDocument, issue: Issue): boolean {
  const { props } = doc.blocks[issue.block];
  switch (issue.check) {
    case "media.image-src-missing":
    case "media.video-url-scheme":
    case "html.external-resource":
      return true;
    case "media.video-source-missing":
      return typeof props.src !== "string" || !props.src.trim();
    case "html.empty":
      return typeof props.html !== "string" || !props.html.trim();
    default:
      return false;
  }
}

async function check(source: string, candidate: string): Promise<Finding[]> {
  const original = await loadDocBundle(source, "doc.json");
  if ("error" in original) return [unreadable("source.schema", "doc.json", original.error.detail)];
  const draft = await loadDocBundle(candidate, "doc.json");
  if ("error" in draft) return [unreadable("candidate.schema", "doc.json", draft.error.detail)];

  const doc = draft.document;
  const findings: Finding[] = [];
  if (!doc.blocks[doc.root].children.length) {
    findings.push(unreadable("document.empty", doc.root, "The draft has no content blocks."));
  }
  // The root carries page metadata. Only its descendants render as blocks.
  for (const block of orderedBlocks(doc)) {
    findings.push(...await checkBlock(candidate, block));
  }
  for (const issue of lint(doc, original.document)) {
    if (missingContent(doc, issue)) issue.severity = "unreadable";
    findings.push(issue);
  }
  return findings;
}

const args = Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString]);
const program = Schema.decodeUnknownEffect(args)(process.argv.slice(2)).pipe(
  Effect.matchEffect({
    onFailure: () => Effect.succeed([unreadable("usage", "cli", "Expected source and candidate bundle directories.")]),
    onSuccess: ([source, candidate]) => io(() => check(resolve(source), resolve(candidate))).pipe(
      Effect.catch(error => Effect.succeed([unreadable("validator.error", "doc.json", error.message)])),
    ),
  }),
  Effect.map(findings => console.log(JSON.stringify({
    readable: !findings.some(issue => issue.severity === "unreadable"),
    findings,
  }))),
);

await runScript(program);
