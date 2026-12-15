import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ALL_BLOCK_CHOICE_TYPES, ALL_COMPONENTS, NON_NARRATIVE_BLOCK_CHOICE_ENTRIES } from "@codecaine-ai/docs-model";
import { JUDGE_CHECKS } from "@codecaine-ai/docs-server/judge";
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
      // A writer can finish a whole page in one batch without ever seeing a component card.
      const task = guide.match(/<reader_task>([\s\S]*?)<\/reader_task>/)?.[1];
      expect(task).toMatch(/where readers start.*decide or do.*main question/);
      expect(task).toMatch(/who can act.*must be ready.*limits/);
      expect(task).toMatch(/short prerequisites.*first use.*document reference.*resume/);
      expect(task).toMatch(/one-time setup.*repeat work.*handoff.*checks and recovery/);
      expect(task).toMatch(/success.*confirmation proves.*pending.*actual result/);
      expect(task).toMatch(/symptom.*first check.*status.*where to resume/);
      expect(guide).toMatch(/warnings and prerequisites before the action/);
      expect(guide).toMatch(/essential facts visible.*hovering.*app/);
      expect(guide).toMatch(/entry page at reading width.*failure paths/);
      expect(guide).toMatch(/Use checklists.*only to track status/);
      expect(guide).toMatch(/Rebuild useful relationships.*return paths and joins/);

      // A catalog lookup must put the rule with its block, even outside a writing task.
      const entry = (type: string) => catalog.split("\n").find(line => line.includes("`" + type + "` for "));
      expect(entry("heading")).toMatch(/by task.*one-time setup.*repeat/);
      expect(entry("list-item")).toMatch(/number sequential human steps.*checks and recovery.*role restriction/);
      expect(entry("callout")).toMatch(/preventive action.*amount and unit.*inside a titled callout.*support its message.*outside/);
      expect(entry("process-outline")).toMatch(/local retries.*under the step.*loops across stages/);
      expect(entry("component-tree")).toMatch(/screen labels.*JSX.*hooks/);
      expect(entry("state-shape")).toMatch(/omitted fields.*null.*visible without expanding/);
      expect(entry("image-grid")).toContain("heading or caption");
      expect(entry("app-embed")).toMatch(/try.*expect.*cannot load/);

      const { canvas, code, "structured-table": table } = COMPONENT_MICRO_CARDS;
      for (const text of [guide, catalog, canvas]) {
        expect(text).toMatch(/short roles.*exact names.*request.*data it returns/);
        expect(text).toMatch(/line style.*one meaning.*key before/);
        expect(text).toMatch(/exact fields.*both ends.*zero.*crow's-foot/);
        expect(text).toMatch(/trigger.*condition.*refused event.*state stays/);
        expect(text).toMatch(/optional step branches off.*two paths rejoin/);
        expect(text).toContain("one check per step in dependency order");
      }
      for (const text of [guide, canvas]) expect(text).toMatch(/shared resource once.*capacity.*waits/);
      for (const text of [guide, entry("structured-table"), table]) {
        expect(text).toContain("shared units");
        expect(text).toMatch(/one matrix.*short exception.*cell.*longer exception below/);
        expect(text).toMatch(/lookup determines the route.*structured-table first.*same labels.*canvas flow/);
      }
      for (const text of [guide, entry("code"), code]) {
        expect(text).toMatch(/focused diff.*examples complete.*line or range.*without changing the output/);
        expect(text).toMatch(/request with its reply.*compare replies.*request order/);
        expect(text).toMatch(/configuration.*copy as is.*omissions/);
        expect(text).toMatch(/compare setting values.*filename/);
      }
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS.chart]) {
        expect(text).toMatch(/measured zero.*missing value/);
        expect(text).toMatch(/orientation.*readable.*Horizontal bars.*label every value/);
        expect(text).toContain("label it with both values and units");
      }
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS["interaction-surface"]]) {
        expect(text).toMatch(/reads, changes and events.*refusal.*operation/);
      }
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS["file-tree"]]) {
        expect(text).toMatch(/paths and sibling files.*short notes in the tree/);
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
