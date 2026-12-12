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
      // Batch authors may never see a component card. Both entry points must explain the choice.
      for (const text of [guide, catalog]) {
        expect(text).toContain("ownership boundaries or alternate paths");
        expect(text).toContain("Pair a fallback order with one short takeaway");
        expect(text).toContain("fatal errors next to a retry loop");
        expect(text).toContain("enlarge the decision and outline the surrounding stages");
        expect(text).toContain("exact flag value it sets");
        expect(text).toContain("local retries and exceptions under the step they affect");
        expect(text).toContain("loops across stages and paths that rejoin with canvas");
        expect(text).toContain("visible without expanding descriptions");
        expect(text).toContain("position, proportion or visible changes");
        expect(text).toContain("Open a page in 1 to 4 sentences");
      }
      const visuals = guide.match(/<visuals_first>([\s\S]*?)<\/visuals_first>/)?.[1];
      expect(visuals).toContain("Open with a short paragraph");
      for (const text of [visuals, COMPONENT_MICRO_CARDS.code]) {
        expect(text).toMatch(/usual command first.*exception in a callout.*replacement.*copyable block.*Quick Start/);
      }
      for (const text of [visuals, COMPONENT_MICRO_CARDS["structured-table"]]) {
        expect(text).toContain("one row per decision directly above the conditions");
        expect(text).toContain("two columns for the decision and result");
        expect(text).toContain("bold the word “resumes” in the Reject row");
        expect(text).toContain("short decision labels so readers can see the result without scrolling sideways");
        expect(text).toMatch(/outcome in its row.*attributes\.bold.*surprising action.*step that cancels it in the same row/);
        expect(text).toContain("what a skipped path leaves undone");
      }
      for (const text of [visuals, COMPONENT_MICRO_CARDS["structured-table"], COMPONENT_MICRO_CARDS.code]) {
        expect(text).toMatch(/Below the table.*when to run each action in one short sentence.*Name the step and its trigger.*Follow each sentence with the exact condition in a separate copyable code block/);
      }
      expect(COMPONENT_MICRO_CARDS.canvas).toContain("a column for a narrow flow");
      expect(COMPONENT_MICRO_CARDS.canvas).not.toContain("Run the main path on one row");
      for (const text of [visuals, COMPONENT_MICRO_CARDS.canvas]) {
        expect(text).toContain("what the server and each helper do");
        expect(text).toMatch(/narrow page, stack the uploads, queue and helpers vertically.*check the text at page width/);
        expect(text).toContain("document.size.width and document.size.height");
        expect(text).toMatch(/uploads can overlap.*draw the queue inside the server map.*two uploads feeding one queue/);
      }
      for (const text of [visuals, catalog, COMPONENT_MICRO_CARDS.canvas]) {
        expect(text).toMatch(/narrow server maps.*short roles.*each role to its exact process name in a table just below/);
        expect(text).toContain("map their roles after the opening and before setup steps");
        expect(text).toContain("port numbers in a table below the map. Omit them from map labels");
        expect(text).toContain("stack one condition per step vertically");
        expect(text).toContain("Check the address before the private route");
        expect(text).toContain("Prefer a wider frame when labels fit. Add height as needed");
      }
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS.code]) {
        expect(text).toContain("complete code block readers can copy as is");
        expect(text).toContain("Apply any omissions in the example itself");
        expect(text).toMatch(/provider warning first.*working example.*before lookup tables/);
      }
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS.canvas, COMPONENT_MICRO_CARDS["structured-table"]]) {
        expect(text).toMatch(/start with a structured-table of address types.*Follow it with a compact canvas flow/);
        expect(text).toContain("Keep exact IP ranges in the table");
        expect(text).toContain("Use short labels for the listed addresses");
        expect(text).toContain("each condition and fallback in the table itself");
        expect(text).not.toContain("no other typed block or short list fits");
      }
      expect(visuals).toContain("table first for lookup, then a canvas flow");
      expect(visuals).toContain("Keep exact IP ranges in the table only");
      expect(visuals).toContain("each condition and fallback in the table itself");
      expect(visuals).toMatch(/provider warning first.*working example.*before lookup tables/);
      expect(visuals).toContain("complete, copyable example for each case");
      expect(visuals).toContain("Rebuild useful relationships in a typed visual");
      expect(visuals).toContain("draw a canvas flow");
      expect(visuals).toContain("which setting wins");
      expect(visuals).toContain("what can retry and what stops immediately");
      expect(visuals).toContain("On a server setup page, open with two sentences");
      expect(visuals).toContain("follow with a compact canvas system-map");
      expect(visuals).toContain("exact flag and value on the branch that sets it");
      expect(visuals).toContain("Then start setup");
      expect(visuals).toContain("Check the retry diagram at page width");
      expect(visuals).toContain("draw just the decision and its exits in larger type");
      expect(visuals).toContain("surrounding stages in a short process-outline");
      expect(visuals).toContain("visible without expanding a block");
      expect(visuals).not.toContain("before prose");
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
