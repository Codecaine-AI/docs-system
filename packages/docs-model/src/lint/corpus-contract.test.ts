import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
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
  sequenceExtraLintRules,
  stackExtraLintRules,
  stateShapeLintRules,
  structuredTableLintRules,
  workflowTreeLintRules,
} from "./index";
import { validateDocDocument } from "../doc-schema";
import { projectToMarkdown } from "../project-markdown";

const docsRoot = resolve(import.meta.dir, "../../../../docs");
const VOCAB_PREFIX = "10-system-design/40-block-vocabulary/";

async function corpusDoc(path: string) {
  const result = validateDocDocument(JSON.parse(await readFile(resolve(docsRoot, path, "doc.json"), "utf8")));
  if (!result.ok) throw new Error(`Invalid rule source ${path}: ${JSON.stringify(result.issues)}`);
  return result.document;
}

test("every lint references valid corpus guidance and lives on its owning standard or block vocabulary page", async () => {
  const catalog = await corpusDoc("10-system-design/10-doc-standards/60-lints-and-checks");
  const catalogMarkdown = projectToMarkdown(catalog);
  const renderedCache = new Map<string, string>();

  const getRendered = async (path: string) => {
    const cached = renderedCache.get(path);
    if (cached !== undefined) return cached;
    const doc = await corpusDoc(path);
    expect(lintDocument(doc, { phase: "complete" }).blocking).toEqual([]);
    const md = projectToMarkdown(doc);
    renderedCache.set(path, md);
    return md;
  };

  // Core lintRules: block-specific rules (40-block-vocabulary/*) live on their own block vocabulary page;
  // document-wide, style, layout, and cross-block asset rules appear on 60-lints-and-checks.
  for (const rule of lintRules) {
    const sourceMarkdown = await getRendered(rule.docsPath);
    if (rule.docsPath.startsWith(VOCAB_PREFIX)) {
      expect(sourceMarkdown).toContain(rule.id);
    } else {
      expect(catalogMarkdown).toContain(rule.id);
    }
  }

  // Every CP6-CP16 block rule also lives vertically on its own block vocabulary page.
  const blockRulePacks = [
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
  for (const rule of blockRulePacks) {
    expect(rule.docsPath.startsWith(VOCAB_PREFIX)).toBe(true);
    const vocabMarkdown = await getRendered(rule.docsPath);
    expect(vocabMarkdown).toContain(rule.id);
  }

  expect(lintDocument(catalog, { phase: "complete" }).blocking).toEqual([]);
});
