import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ALL_BLOCK_CHOICE_TYPES, ALL_COMPONENTS } from "@codecaine-ai/docs-model";
import { JUDGE_CHECKS } from "@codecaine-ai/docs-server/judge";
import { CORE_RULE_REGISTRY, renderCoreAuthoringGuideXml } from "../authoring-guide";
import { runWriteGate } from "../gate";
import { createInteractionService } from "../service";

describe("cp17 · Block Choice Map, Shape-in-Prose Judge, and Lessons Page", () => {
  test("docs_begin XML and docs_guidance(components) both expose all registered block types", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp17-choice-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "ChoiceDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "ChoiceDemo",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );

    const service = createInteractionService({
      watchFs: false,
      judgmentEngine: null,
      managed: true,
      env: { CODECAINE_DOCS_BUILD: "test" },
    });

    try {
      const begin = await service.call(workspace, "docs_begin", {});
      const taskId = String(begin.structuredContent!.task_id);
      const beginText = begin.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

      const comp = await service.call(workspace, "docs_guidance", {
        task_id: taskId,
        topic: "components",
      });
      const compText = comp.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

      const registeredTypes = ALL_COMPONENTS.flatMap((c) => c.manifest.ownedTypes);
      expect(ALL_BLOCK_CHOICE_TYPES.length).toBe(registeredTypes.length);
      for (const blockType of registeredTypes) {
        expect(beginText).toContain(blockType);
        expect(compText).toContain(`\`${blockType}\``);
      }
      expect(compText).toContain("## Block Choice Map");
      expect(compText).toContain("### Shape-to-Block Lookup Table");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("judge.shape-in-prose names typed blocks from the block-choice map and is registered", () => {
    const check = JUDGE_CHECKS.find((c) => c.id === "judge.shape-in-prose");
    expect(check).toBeDefined();
    expect(check?.mode).toBe("advise");
    expect(check?.appliesTo).toEqual(["paragraph", "list-item"]);
    for (const blockType of [
      "state-shape",
      "structured-table",
      "interaction-surface",
      "sequence",
      "stack",
      "process-outline",
      "file-tree",
      "file-explorer",
      "call-stack",
      "component-tree",
      "code",
      "pseudocode",
      "image-grid",
    ]) {
      expect(check?.problem).toContain(blockType);
    }

    const reg = CORE_RULE_REGISTRY.find((r) => r.id === "judge.shape-in-prose");
    expect(reg).toBeDefined();
    expect(renderCoreAuthoringGuideXml()).toContain("<block_selection>");
  });

  test("writing lints guide docs/10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints passes the combined write gate cleanly", async () => {
    const lessonsPath = resolve(import.meta.dir, "../../../../docs/10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints/doc.json");
    const doc = JSON.parse(readFileSync(lessonsPath, "utf8"));
    const gate = await runWriteGate({
      doc,
      pageKey: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
      taskBaseline: null,
      touchedBlocks: new Set(),
    });
    expect(gate.blocking).toEqual([]);
  });
});
