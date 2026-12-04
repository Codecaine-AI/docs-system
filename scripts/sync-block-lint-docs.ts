#!/usr/bin/env bun
/**
 * Vertically syncs block-specific lint and Judge tables onto each block's own
 * vocabulary page under docs/10-system-design/40-block-vocabulary/, keeps
 * 60-lints-and-checks focused on how linting works + document/asset rules,
 * and updates any affected docs-model projection goldens.
 *
 * Re-runnable and idempotent (safe for Chart Block and Canvas Diagram Families).
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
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
  lintRules,
  mediaLintRules,
  processOutlineExtraLintRules,
  pseudocodeExtraLintRules,
  runLintRules,
  sequenceExtraLintRules,
  stackExtraLintRules,
  stateShapeLintRules,
  structuredTableLintRules,
  type LintRule,
} from "../packages/docs-model/src/lint/index";
import { serializeDocDocument, validateDocDocument, type DocDocument } from "../packages/docs-model/src/doc-schema";
import { projectToMarkdown } from "../packages/docs-model/src/project-markdown";
import { CORE_RULE_REGISTRY, type RegisteredRule } from "../packages/docs-mcp/src/authoring-guide";
import { isGatedStyleRule } from "../packages/docs-mcp/src/lint-feedback";

const REPO_ROOT = resolve(import.meta.dir, "..");
const DOCS_ROOT = resolve(REPO_ROOT, "docs");
const GOLDENS_DIR = resolve(REPO_ROOT, "packages/docs-model/src/__tests__/goldens/projection");

const CARD_TO_VOCAB_PATH: Record<string, string> = {
  "structured-table": "10-system-design/40-block-vocabulary/40-structured-reference/30-structured-table",
  code: "10-system-design/40-block-vocabulary/20-code/10-code-block",
  pseudocode: "10-system-design/40-block-vocabulary/20-code/20-pseudocode",
  "state-shape": "10-system-design/40-block-vocabulary/40-structured-reference/10-state-shape",
  "interaction-surface": "10-system-design/40-block-vocabulary/40-structured-reference/20-interaction-surface",
  "file-tree": "10-system-design/40-block-vocabulary/30-trees-and-paths/10-file-tree",
  "file-explorer": "10-system-design/40-block-vocabulary/30-trees-and-paths/20-file-explorer",
  "call-stack": "10-system-design/40-block-vocabulary/30-trees-and-paths/30-call-stack",
  "component-tree": "10-system-design/40-block-vocabulary/30-trees-and-paths/40-component-tree",
  "process-outline": "10-system-design/40-block-vocabulary/50-flow-and-diagrams/10-process-outline",
  stack: "10-system-design/40-block-vocabulary/50-flow-and-diagrams/30-stack",
  sequence: "10-system-design/40-block-vocabulary/50-flow-and-diagrams/40-sequence",
  canvas: "10-system-design/40-block-vocabulary/50-flow-and-diagrams/50-canvas",
  chart: "10-system-design/40-block-vocabulary/50-flow-and-diagrams/60-chart",
  image: "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/16-image",
  "image-grid": "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/19-image-grid",
  video: "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/17-video",
  html: "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/18-html",
  "app-embed": "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text",
};

const ALL_CODE_RULES: readonly LintRule[] = [
  ...lintRules,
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
];

interface RuleRow {
  id: string;
  engine: "Rules" | "Judge";
  policy: "Gate" | "Advise";
  summary: string;
}

function trimSummary(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const words = clean.split(" ");
  if (words.length <= 14) return clean;
  return words.slice(0, 14).join(" ");
}

const regById = new Map<string, RegisteredRule>(CORE_RULE_REGISTRY.map((r) => [r.id, r]));
const rowsByVocabPath = new Map<string, Map<string, RuleRow>>();

function addRow(vocabPath: string, row: RuleRow) {
  const map = rowsByVocabPath.get(vocabPath) ?? new Map<string, RuleRow>();
  if (!map.has(row.id)) map.set(row.id, row);
  rowsByVocabPath.set(vocabPath, map);
}

// 1) All code rules whose docsPath lives under 40-block-vocabulary/
for (const rule of ALL_CODE_RULES) {
  if (!rule.docsPath.startsWith("10-system-design/40-block-vocabulary/")) continue;
  const reg = regById.get(rule.id);
  const gated =
    reg?.mode === "gate" ||
    rule.severity === "error" ||
    isGatedStyleRule(rule.id);
  addRow(rule.docsPath, {
    id: rule.id,
    engine: "Rules",
    policy: gated ? "Gate" : "Advise",
    summary: trimSummary(reg?.promptRule ?? rule.suggestion),
  });
}

// 2) All component rules in CORE_RULE_REGISTRY (catches Judge checks + sidecar checks like sequence.* and canvas)
for (const reg of CORE_RULE_REGISTRY) {
  if (reg.card === "core") continue;
  if (reg.id === "media.asset-missing") continue; // cross-block disk rule stays on 60-lints-and-checks too
  const vocabPath = CARD_TO_VOCAB_PATH[reg.card];
  if (!vocabPath) continue;
  addRow(vocabPath, {
    id: reg.id,
    engine: reg.engine === "judge" ? "Judge" : "Rules",
    policy: reg.mode === "gate" ? "Gate" : "Advise",
    summary: trimSummary(reg.promptRule),
  });
}

// The visual readability judge check reads the rendered PNG of a canvas and of a chart.
for (const card of ["canvas", "chart"] as const) {
  addRow(CARD_TO_VOCAB_PATH[card]!, {
    id: "judge.diagram-readable",
    engine: "Judge",
    policy: "Advise",
    summary: "Flags overlapping labels, clipped text, or illegible layout on rendered PNG",
  });
}

// Add callout semantic judgment check to 14-callout alongside structure.callout-focus
const calloutJudgment = regById.get("judgment.callout-message");
if (calloutJudgment) {
  addRow("10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/14-callout", {
    id: calloutJudgment.id,
    engine: "Judge",
    policy: calloutJudgment.mode === "gate" ? "Gate" : "Advise",
    summary: trimSummary(calloutJudgment.promptRule),
  });
}

// Add shared file-tree note on 20-file-explorer by referencing its own + shared checks
for (const sharedId of ["file-tree.empty-entries", "file-tree.path-format", "file-tree.duplicate-path", "file-tree.rename-from", "file-tree.note-length", "judge.file-tree-note-value"]) {
  const reg = regById.get(sharedId);
  if (!reg) continue;
  addRow(CARD_TO_VOCAB_PATH["file-explorer"]!, {
    id: reg.id,
    engine: reg.engine === "judge" ? "Judge" : "Rules",
    policy: reg.mode === "gate" ? "Gate" : "Advise",
    summary: trimSummary(reg.promptRule),
  });
}

// Add image.alt and media.asset-missing context to 16-image, 19-image-grid, 17-video
const imgAltReg = regById.get("structure.image-alt");
if (imgAltReg) {
  addRow(CARD_TO_VOCAB_PATH.image!, {
    id: imgAltReg.id,
    engine: "Rules",
    policy: "Gate",
    summary: trimSummary(imgAltReg.promptRule),
  });
}
const assetMissingReg = regById.get("media.asset-missing");
if (assetMissingReg) {
  for (const key of ["image", "image-grid", "video", "app-embed"] as const) {
    addRow(CARD_TO_VOCAB_PATH[key]!, {
      id: assetMissingReg.id,
      engine: "Rules",
      policy: "Gate",
      summary: trimSummary(assetMissingReg.promptRule),
    });
  }
}

function goldenFileFor(relPath: string): string {
  return resolve(GOLDENS_DIR, `docs__${relPath.replaceAll("/", "__")}.md`);
}

function saveDocAndGolden(relPath: string, doc: DocDocument): void {
  const validated = validateDocDocument(doc);
  if (!validated.ok) {
    throw new Error(`Invalid doc after sync (${relPath}): ${JSON.stringify(validated.issues)}`);
  }
  const coreReport = lintDocument(validated.document, { phase: "complete" });
  if (coreReport.blocking.length > 0) {
    throw new Error(`Blocking core lint on ${relPath}: ${JSON.stringify(coreReport.blocking)}`);
  }
  const tableReport = runLintRules(validated.document, { phase: "complete" }, structuredTableLintRules);
  if (tableReport.findings.some((f) => f.blockId === "tbl-lints-and-checks")) {
    throw new Error(`Table lint on ${relPath}: ${JSON.stringify(tableReport.findings)}`);
  }
  const abs = resolve(DOCS_ROOT, relPath, "doc.json");
  writeFileSync(abs, serializeDocDocument(validated.document));
  const golden = goldenFileFor(relPath);
  if (existsSync(golden)) {
    writeFileSync(golden, projectToMarkdown(validated.document));
  }
}

// 3) Upsert `## Lints and Checks` on every vocabulary page
let updatedVocab = 0;
for (const [relPath, rowMap] of [...rowsByVocabPath.entries()].sort()) {
  const abs = resolve(DOCS_ROOT, relPath, "doc.json");
  const doc = JSON.parse(readFileSync(abs, "utf8")) as DocDocument;
  const root = doc.blocks[doc.root];
  if (!root) throw new Error(`Missing root in ${relPath}`);

  const rows = [...rowMap.values()].sort((a, b) => {
    if (a.policy !== b.policy) return a.policy === "Gate" ? -1 : 1;
    if (a.engine !== b.engine) return a.engine === "Rules" ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  doc.blocks["h-lints-and-checks"] = {
    id: "h-lints-and-checks",
    type: "heading",
    props: { level: 2 },
    text: [{ insert: "Lints and Checks" }],
    children: [],
  };
  doc.blocks["p-lints-and-checks"] = {
    id: "p-lints-and-checks",
    type: "paragraph",
    props: {},
    text: [
      { insert: "These block-specific checks run under " },
      { insert: "Lints and Checks", attributes: { reference: { kind: "doc", path: "10-system-design/10-doc-standards/60-lints-and-checks" } } },
      { insert: " when an agent writes or checks this block." },
    ],
    children: [],
  };

  // Respect structured-table.single-row: use a bullet for 1 check, table for 2+ checks.
  delete doc.blocks["tbl-lints-and-checks"];
  delete doc.blocks["li-lints-and-checks"];
  root.children = root.children.filter((id) => id !== "tbl-lints-and-checks" && id !== "li-lints-and-checks");

  let bodyBlockId: string;
  if (rows.length === 1) {
    const r = rows[0]!;
    bodyBlockId = "li-lints-and-checks";
    doc.blocks[bodyBlockId] = {
      id: bodyBlockId,
      type: "list-item",
      props: {},
      text: [
        { insert: r.id, attributes: { code: true } },
        { insert: ` (${r.engine}, ${r.policy}) checks that ${r.summary.charAt(0).toLowerCase()}${r.summary.slice(1)}.` },
      ],
      children: [],
    };
  } else {
    bodyBlockId = "tbl-lints-and-checks";
    doc.blocks[bodyBlockId] = {
      id: bodyBlockId,
      type: "structured-table",
      props: {
        columns: ["Rule ID", "Engine", "Policy", "What It Checks"],
        rows: rows.map((r) => [
          [{ insert: r.id, attributes: { code: true } }],
          r.engine,
          r.policy,
          r.summary,
        ]),
        title: "Block Lints and Checks",
      },
      children: [],
    };
  }

  for (const id of ["h-lints-and-checks", "p-lints-and-checks", bodyBlockId]) {
    if (!root.children.includes(id)) root.children.push(id);
  }
  saveDocAndGolden(relPath, doc);
  updatedVocab++;
}

// 4) Slim 60-lints-and-checks `al-table-components` to cross-block asset rules + pointer to Block Vocabulary
const lintsDocPath = "10-system-design/10-doc-standards/60-lints-and-checks";
const lintsDoc = JSON.parse(readFileSync(resolve(DOCS_ROOT, lintsDocPath, "doc.json"), "utf8")) as DocDocument;
if (lintsDoc.blocks["al-h3-components"]) {
  lintsDoc.blocks["al-h3-components"].text = [{ insert: "Cross-Block Asset Rules and Block Vocabulary Lints" }];
}
if (lintsDoc.blocks["al-components-lead"]) {
  lintsDoc.blocks["al-components-lead"].text = [
    { insert: "Cross-block asset rules run on every media or sidecar block. Block-specific lints and Judge checks live on each block's own page under " },
    { insert: "Block Vocabulary", attributes: { reference: { kind: "doc", path: "10-system-design/40-block-vocabulary" } } },
    { insert: "." },
  ];
}
if (lintsDoc.blocks["al-table-components"]) {
  lintsDoc.blocks["al-table-components"].props = {
    title: "Cross-block asset lint rules",
    columns: ["Rule ID", "Checks", "Severity", "Gate"],
    rows: [
      [
        "bundle-relative-src",
        [
          { insert: "Rejects bare " },
          { insert: "assets/...", attributes: { code: true } },
          { insert: " paths on canvas, sequence, image, video, and app-embed poster props" },
        ],
        "Error",
        "Complete phase",
      ],
      [
        "media.asset-missing",
        [
          { insert: "Checks that every local " },
          { insert: "./assets/...", attributes: { code: true } },
          { insert: " media or poster file exists inside the bundle" },
        ],
        "Warning",
        [{ insert: "docs_check", attributes: { code: true } }],
      ],
    ],
  };
}
saveDocAndGolden(lintsDocPath, lintsDoc);

console.log(`Synced ${updatedVocab} block vocabulary pages and updated ${lintsDocPath}.`);
