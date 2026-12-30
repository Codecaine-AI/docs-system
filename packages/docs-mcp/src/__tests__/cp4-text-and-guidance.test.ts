import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyOps, isAgentMutationEnvelope, isDocBlockType, type DocDocument, type DocOp } from "@codecaine-ai/docs-model";
import {
  COMPONENT_MICRO_CARDS,
  CORE_RULE_REGISTRY,
  renderCoreAuthoringGuideXml,
} from "../authoring-guide";
import { STYLE_RULE_POLICY, judgmentRules } from "../lint-feedback";
import { createDocsTools, type TaskBaselines } from "../tools";
import { createInteractionService } from "../service";
import { INSTRUCTIONS } from "../instructions";

function memoryBaselines<T = DocDocument | null>(): TaskBaselines<T> {
  const map = new Map<string, T>();
  return {
    get: (taskId, key) => map.get(`${taskId}::${key}`),
    set: (taskId, key, doc) => { map.set(`${taskId}::${key}`, doc); },
  };
}

describe("cp4 · Text, Page Checks, and 4-Layer XML Guidance", () => {
  test("every gated rule in STYLE_RULE_POLICY, judgmentRules, and CORE_RULE_REGISTRY is documented and XML cards follow their own rules", () => {
    const xml = renderCoreAuthoringGuideXml();
    expect(xml).toContain("<docs_authoring_guide>");
    expect(xml).toContain("Simplified Technical English (ASD-STE100)");
    expect(xml).toContain("<how_it_works>");
    expect(xml).toContain("<block_selection>");
    // Self-dogfood: guide and all 14 cards must have zero em dashes and zero semicolons
    expect(xml).not.toContain("—");
    expect(xml).not.toContain(";");
    const registryIds = new Set(CORE_RULE_REGISTRY.map((r) => r.id));
    for (const [id, policy] of Object.entries(STYLE_RULE_POLICY)) {
      if (policy.gate) expect(registryIds.has(id)).toBe(true);
    }
    for (const rule of judgmentRules) {
      if (rule.gate) expect(registryIds.has(rule.id)).toBe(true);
    }
    for (const rule of CORE_RULE_REGISTRY) {
      if (rule.card === "core" && rule.mode === "gate") {
        expect(xml).toContain(rule.promptRule);
      }
    }
    for (const [name, card] of Object.entries(COMPONENT_MICRO_CARDS)) {
      expect(card.trim().startsWith("<")).toBe(true);
      expect(card.trim().endsWith(">")).toBe(true);
      expect(card).not.toContain("—");
      expect(card).not.toContain(";");
      expect(name.length).toBeGreaterThan(0);
    }
    // Always-on prompt stays under 800 bytes and 12 lines (mcp.test.ts invariant)
    expect(INSTRUCTIONS).toMatch(/reader’s main question.*prerequisites.*checks and recovery/);
    expect(INSTRUCTIONS).toMatch(/decision.*visual.*risk.*child pages/i);
    expect(INSTRUCTIONS.split("\n").length).toBeLessThanOrEqual(12);
    expect(Buffer.byteLength(INSTRUCTIONS, "utf8")).toBeLessThanOrEqual(800);
  });

  test("a writer can use the startup examples as insertBlock props in one batch", () => {
    const examples = renderCoreAuthoringGuideXml().matchAll(/<props blockType="([^"]+)" use="([^"]+)">(.+?)<\/props>/g);
    const ops = Array.from(examples, ([, blockType, use, json], index): DocOp => {
      if (!isDocBlockType(blockType)) throw new Error(`Unknown example block ${blockType}`);
      return {
        type: "insertBlock", blockType, blockId: use.replaceAll(" ", "-"), props: JSON.parse(json),
        parentId: "root", index, text: [{ insert: blockType === "code" ? "a\nb\nc\nd" : "Example" }],
      };
    });
    const result = applyOps({
      schemaVersion: 1, id: "examples", root: "root",
      blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
    }, ops);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const { blocks } = result.doc;
    expect(blocks.bullet.props).toEqual({});
    expect(blocks.step.props.ordered).toBe(true);
    expect(blocks["open-task"].props.checked).toBe(false);
    expect(blocks.warning.props.tone).toBe("warning");
    expect(blocks["line-note"].props.annotations).toHaveLength(1);
  });

  test("gate runs STE rules + page density rules with one owner per rule", async () => {
    const docsRoot = mkdtempSync(join(tmpdir(), "docs-cp4-gate-"));
    try {
      const baselines = memoryBaselines();
      const tools = createDocsTools({
        resolveProject: async () => ({ id: "p", docsRoot }),
        taskBaselines: baselines,
        judgmentEngine: undefined,
      });
      const byName = new Map(tools.map((t) => [t.name, t]));
      const ctx = { taskId: "task-cp4" };

      const created = await byName.get("docs_create")!.execute(
        { project: "p", path: "10-text", title: "Text Checks", expected_absent: true },
        ctx,
      );
      let hash = String(created.structuredContent!.hash);

      // 1. Long sentence (>25 words) triggers ste.sentence-length and NOT duplicate writing.sentence-length
      const longSentence = await byName.get("docs_insert")!.execute(
        {
          project: "p",
          path: "10-text",
          expected_hash: hash,
          parentId: "root",
          index: 0,
          type: "paragraph",
          markdown: "This single descriptive sentence intentionally keeps adding extra words one after another until it clearly exceeds the twenty five word limit enforced by the automated style gate.",
        },
        ctx,
      );
      expect(longSentence.isError).toBeUndefined();
      expect(longSentence.structuredContent?.ok).toBe(false);
      const issues1 = longSentence.structuredContent?.issues as Array<{ check: string }>;
      expect(issues1.some((i) => i.check === "ste.sentence-length")).toBe(true);
      expect(issues1.some((i) => i.check === "writing.sentence-length")).toBe(false);
      hash = String(longSentence.structuredContent!.hash);

      // 2. The run exceeds 120 words only after the third paragraph.
      const p2 = await byName.get("docs_insert")!.execute(
        { project: "p", path: "10-text", expected_hash: hash, parentId: "root", index: 1, type: "paragraph", markdown: "The team records the results from each test in the report. ".repeat(5) },
        ctx,
      );
      hash = String(p2.structuredContent!.hash);
      const p3 = await byName.get("docs_insert")!.execute(
        { project: "p", path: "10-text", expected_hash: hash, parentId: "root", index: 2, type: "paragraph", markdown: "Each report describes the cause of the failure and the fix. ".repeat(4) },
        ctx,
      );
      expect(p3.isError).toBeUndefined();
      expect(p3.structuredContent?.ok).toBe(false);
      const issues3 = p3.structuredContent?.issues as Array<{ check: string }>;
      expect(issues3.some((i) => i.check === "page.wall-of-text")).toBe(true);
    } finally {
      rmSync(docsRoot, { recursive: true, force: true });
    }
  });

  test("docs_begin pushes XML authoring guide inline and docs_insert pushes component micro-card once per task", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp4-service-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "Demo" }));
    writeFileSync(join(docsDir, "doc.json"), JSON.stringify({ schemaVersion: 1, id: "root-doc", title: "Demo", root: "root", blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } } }));
    const service = createInteractionService({
      watchFs: false,
      judgmentEngine: null,
      managed: true,
      env: { CODECAINE_DOCS_BUILD: "test" },
    });
    try {
      const caps = await service.call(workspace, "docs_capabilities", {});
      const topics = caps.structuredContent?.topics as Array<{ id: string; required_for: string[] }>;
      const styleEntry = topics.find((t) => t.id === "style");
      expect(styleEntry?.required_for).toEqual([]);
      const projectId = (caps.structuredContent?.projects as Array<{ id: string }>)[0]!.id;

      // docs_begin returns XML authoring guide inline and unlocks editing immediately
      const begin = await service.call(workspace, "docs_begin", {});
      expect(begin.isError).toBeUndefined();
      const taskId = String(begin.structuredContent!.task_id);
      const guide = String(begin.structuredContent!.authoring_guide);
      expect(guide).toContain("<docs_authoring_guide>");
      // Writers get the judgment call before they open any optional reference or create a page.
      expect(guide).toMatch(/top page.*visual.*risk/i);
      expect(guide).toMatch(/keep.*values.*decision/i);
      expect(guide).toMatch(/child pages.*link back/i);
      expect(guide).toContain("standards-structure");

      // Create and insert a code block WITHOUT calling docs_guidance(style) first
      const created = await service.call(workspace, "docs_create", {
        project: projectId,
        path: "10-sample",
        title: "Sample",
        expected_absent: true,
        task_id: taskId,
      });
      expect(created.isError).toBeUndefined();
      let hash = String(created.structuredContent!.hash);

      // First docs_insert(type: "code") delivers <code_card> out-of-band while keeping envelope JSON pure
      const firstCode = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-sample",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "code",
        props: { language: "ts" },
        markdown: "const x = 1;",
        task_id: taskId,
      });
      expect(firstCode.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(firstCode.structuredContent)).toBe(true);
      expect(firstCode.content.some((c) => c.type === "text" && c.text.includes("<code_card>"))).toBe(true);
      hash = String(firstCode.structuredContent!.hash);

      // Second docs_insert(type: "code") does NOT re-send <code_card>
      const secondCode = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-sample",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "code",
        props: { language: "ts" },
        markdown: "const y = 2;",
        task_id: taskId,
      });
      expect(secondCode.content.some((c) => c.type === "text" && c.text.includes("<code_card>"))).toBe(false);

      // A fresh writing task can start with a multi-block batch. A stale
      // attempt must not consume any cards before the successful write.
      const batchId = (await service.call(workspace, "docs_begin", {})).structuredContent!.task_id;
      const batch = (expected_hash: string) => service.call(workspace, "docs_apply_ops", {
        project: projectId, task_id: batchId, path: "10-sample", expected_hash,
        ops: ["code", "structured-table", "code"].map((blockType, index) => ({
          type: "insertBlock", blockId: "added-" + index, blockType, parentId: "root", index: index + 2,
          ...(blockType === "code"
            ? { props: { language: "text" }, text: [{ insert: "state=" + index }] }
            : { props: { columns: ["Name", "Count"], rows: [["North", "7"], ["South", "2"]] } }),
        })),
      });
      const stale = await batch(hash);
      expect(stale.isError).toBe(true);
      const saved = await batch(String(secondCode.structuredContent!.hash));
      expect(saved.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(saved.structuredContent)).toBe(true);
      expect(saved.content.slice(-2)).toEqual([
        { type: "text", text: COMPONENT_MICRO_CARDS.code },
        { type: "text", text: COMPONENT_MICRO_CARDS["structured-table"] },
      ]);
      expect(saved.content.filter(c => c.type === "text" && c.text === COMPONENT_MICRO_CARDS.code)).toHaveLength(1);
      const lookup = (component: string) => service.call(workspace, "docs_guidance", { task_id: batchId, component });
      expect((await lookup("code")).content).toHaveLength(1);
      // A writer can also request the card before any write, including for a rich-text subtype.
      const picture = await lookup("image");
      expect(picture.content.at(-1)).toEqual({ type: "text", text: COMPONENT_MICRO_CARDS.image });
      expect((await lookup("image")).content).toHaveLength(1);
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
