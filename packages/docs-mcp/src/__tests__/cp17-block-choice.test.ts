import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ALL_BLOCK_CHOICE_TYPES, ALL_COMPONENTS, NON_NARRATIVE_BLOCK_CHOICE_ENTRIES } from "@codecaine-ai/docs-model";
import { JUDGE_CHECKS } from "@codecaine-ai/docs-server/judge";
import {
  BAR_LOOKUP_RULE, CHART_RULE, CODE_NOTE_RULE, FILE_TREE_RULE, RELATION_RULE, ROLE_MAP_RULE,
  TABLE_COMPARISON_RULE, TABLE_RULE, TRANSITION_RULE, renderBlockChoiceBullets, renderBlockSelectionXml,
} from "@codecaine-ai/docs-model/block-choice";
import { COMPONENT_MICRO_CARDS, CORE_RULE_REGISTRY, renderCoreAuthoringGuideXml } from "../authoring-guide";
import { runWriteGate } from "../gate";
import { createInteractionService } from "../service";

describe("cp17 · Block Choice Map, Shape-in-Prose Judge, and Lessons Page", () => {
  test("docs_begin XML and docs_guidance(components) both expose all registered block types, and canvas's five families as its subtypes", async () => {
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

      // Canvas stays one block. Its five families reach the agent as subtypes of that block, chosen by the family field.
      // Chart's seven chart types follow it the same way, chosen by the chartType field.
      const guide = String(begin.structuredContent!.authoring_guide);
      expect(guide.match(/<block type="canvas"/g)).toHaveLength(1);
      expect(guide).toContain(`<subtypes field="family">`);
      expect([...guide.matchAll(/<subtype id="([^"]+)"[^>]* guide="([^"]+)">/g)].map((match) => [match[1], match[2]])).toEqual([
        ["system-map", "system-map"],
        ["flow", "flow"],
        ["hierarchy", "hierarchy"],
        ["state-machine", "state-machine"],
        ["data-model", "data-model"],
        ["bar", "chart-bar"],
        ["line", "chart-line"],
        ["scatter", "chart-scatter"],
        ["heatmap", "chart-heatmap"],
        ["timeline", "chart-timeline"],
        ["gantt", "chart-gantt"],
        ["quadrant", "chart-quadrant"],
      ]);
      const catalog = String(comp.structuredContent!.guidance);
      // Check the delivered surfaces, without fixing each sentence or its position in the copy.
      expect(guide).toContain(renderBlockSelectionXml());
      expect(catalog).toContain(renderBlockChoiceBullets("  "));
      const task = guide.match(/<reader_task>([\s\S]*?)<\/reader_task>/)?.[1];
      for (const need of [/reader/i, /prerequisite/i, /repeat/i, /recovery/i, /resume/i, /confirmation/i]) {
        expect(task).toMatch(need);
      }
      expect(guide).toMatch(/attributes.reference.*"doc"/);
      expect(guide).toContain("docs_apply_ops");
      // A shared choice should reach a batch author once, and also be on its own first-use card.
      const shared = {
        canvas: [ROLE_MAP_RULE, RELATION_RULE, TRANSITION_RULE],
        chart: [CHART_RULE, BAR_LOOKUP_RULE],
        code: [CODE_NOTE_RULE],
        "structured-table": [TABLE_RULE, TABLE_COMPARISON_RULE],
        "file-tree": [FILE_TREE_RULE],
      } as const;
      for (const [name, rules] of Object.entries(shared)) {
        for (const rule of rules) {
          expect(guide.split(rule)).toHaveLength(2);
          expect(catalog).toContain(rule);
          expect(COMPONENT_MICRO_CARDS[name as keyof typeof shared]).toContain(rule);
        }
      }
      const sequence = await service.call(workspace, "docs_guidance", { task_id: taskId, topic: "sequence-writing" });
      const sequenceGuide = String(sequence.structuredContent!.guidance);
      expect(sequenceGuide).toContain("locked Docs theme");
      expect(sequenceGuide).not.toContain("Set colors and spacing with");
      for (const family of ["system-map", "flow", "hierarchy", "state-machine", "data-model"]) {
        expect(catalog).toContain(`\`family: "${family}"\``);
        expect(registeredTypes).not.toContain(family);
      }
      // One record is a state-shape block. Two or more related records are a data-model board.
      expect(guide).toContain("Avoid for one record with its fields and an example (use state-shape).");
      expect(guide).toContain("Avoid for two or more related records with cardinality (use canvas with family data-model)");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("judge.shape-in-prose names every non-narrative block from the block-choice map in question and problem", () => {
    const check = JUDGE_CHECKS.find((c) => c.id === "judge.shape-in-prose");
    expect(check).toBeDefined();
    expect(check?.mode).toBe("advise");
    expect(check?.appliesTo).toEqual(["paragraph", "list-item"]);
    for (const entry of NON_NARRATIVE_BLOCK_CHOICE_ENTRIES) {
      expect(check?.question).toContain(entry.block);
      expect(check?.problem).toContain(entry.block);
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
