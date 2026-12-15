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
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS.chart]) {
        expect(text).toContain("compare categories and look up exact counts, use horizontal bars with one series");
        expect(text.toLowerCase()).toContain("lookup alone");
        expect(text).toContain("label it with both values and units");
      }
      const visuals = guide.match(/<visuals_first>([\s\S]*?)<\/visuals_first>/)?.[1];
      const voice = guide.match(/<ste_rules>([\s\S]*?)<\/ste_rules>/)?.[1];
      expect(voice).toMatch(/Use "you" or name the role.*Name each role at a handoff/);
      expect(voice).toMatch(/Put warnings first.*ordinary sentences.*either condition or action can come first/);
      expect(voice).toContain("At first use, define a term in parentheses or a separate sentence");
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS["file-tree"]]) {
        expect(text).toMatch(/paths and sibling files.*short notes in the tree/);
      }
      for (const text of [guide, catalog, COMPONENT_MICRO_CARDS.code]) {
        expect(text).toMatch(/compare setting values.*prefer code blocks headed by filename/);
      }
      expect(visuals).toContain("Open with a short paragraph");
      const { canvas, code, "structured-table": table } = COMPONENT_MICRO_CARDS;
      // A writer looking up a single block must find the rule on that block's own line.
      const catalogLines = catalog.split("\n");
      const heading = catalogLines.find((line) => line.includes("`heading` for "));
      for (const text of [visuals, heading]) {
        expect(text).toMatch(/Group instructions by task.*action headings.*Define terms at first use.*rule before the example/);
        expect(text).toMatch(/one-time preparation.*own heading before the steps readers repeat/);
      }
      const listItem = catalogLines.find((line) => line.includes("`list-item` for "));
      for (const text of [voice, listItem]) {
        expect(text).toContain("Use direct commands");
        expect(text).toContain("Give the exact control label before its effect");
      }
      expect(guide).toContain("Number steps the reader performs");
      expect(guide).toMatch(/Use checklists.*only to track status/);
      expect(listItem).toMatch(/number sequential human steps.*track open.*done checklist tasks.*can nest observations under their step/);
      const callout = catalogLines.find((line) => line.includes("`callout` for "));
      for (const text of [visuals, listItem]) {
        expect(text).toMatch(/several roles.*heading about the action.*source restricts the task to one role.*first bullet under the heading.*whole rule with attributes\.bold/);
      }
      for (const text of [visuals, callout]) {
        expect(text).toMatch(/confirmation proves only part.*info callout immediately after the steps.*what it confirms and what it cannot prove/);
        expect(text).toMatch(/If the source gives a way to check the active setting.*own heading after the callout/);
      }
      for (const text of [visuals, listItem]) {
        expect(text).toMatch(/total or main result first.*outcome a bullet.*Nest its details under that bullet/);
      }
      for (const text of [visuals, callout]) {
        expect(text).toContain("Name the preventive action in a warning title");
        expect(text).toMatch(/capacity limit.*exact amount and unit in the title/);
        expect(text).toContain("one or two short bullets inside a titled callout");
      }
      for (const text of [visuals, catalog, canvas]) {
        expect(text).toMatch(/optional step branches off.*two paths rejoin/);
      }
      const tableEntry = catalogLines.find((line) => line.includes("`structured-table` for "));
      // Repeating the full table guidance in the component summary can exceed the client display limit.
      expect(catalog.match(/worked example that spans rows/g)).toHaveLength(1);
      expect(catalog.match(/lookup and a decision path/g)).toHaveLength(1);
      for (const text of [visuals, tableEntry, table]) {
        expect(text).toContain("Keep a short exception in the cell it affects");
        expect(text).toContain("Put shared units in column headers");
        expect(text).toContain("table of roles and actions. Mark only what the source confirms");
        expect(text).toMatch(/If a setting affects only new items.*before-and-after table.*which setting applies by creation time/);
        expect(text).toMatch(/worked example that spans rows once below the table/);
        expect(text).toMatch(/similar fields on one screen.*one table row per field.*exact label and meaning/);
        expect(text).toMatch(/comparing fields.*next action.*bullets below the table.*Bold each condition, then give the action/);
      }
      for (const text of [visuals, code]) {
        expect(text).toMatch(/usual command first.*first use.*exception in a callout.*replacement.*copyable block before the next step/);
        expect(text).toMatch(/symptom.*heading.*first command directly below.*result means/);
      }
      for (const text of [visuals, table]) {
        expect(text).toMatch(/one row per choice.*choice and result.*immediate effect and its consequence/);
        expect(text).toMatch(/attributes\.bold.*unexpected action.*what has not happened yet.*later step.*skipped path/);
        expect(text).toMatch(/interruption.*effects by stage.*only in a troubleshooting table.*each stage a row/);
        expect(text).toMatch(/Start with the status readers can see.*stage if no status appears/);
        expect(text).toMatch(/separate column for what happened.*third for the recovery step.*event that separates/);
        expect(text).toMatch(/If the source gives one instruction for all other statuses.*last row/);
      }
      for (const text of [visuals, table, code]) {
        expect(text).toMatch(/plain language in the choice table.*action name only beside its condition/);
        expect(text).toMatch(/Below the table.*exact button label as a heading when the source gives one.*introduce each condition/);
        expect(text).toMatch(/one sentence naming the action and its trigger.*exact expression in its own code block/);
        expect(text).toMatch(/person’s choice.*what they want to do.*automatic trigger.*state the event/);
      }
      expect(canvas).toContain("a column for a narrow flow");
      expect(canvas).not.toContain("Run the main path on one row");
      for (const text of [visuals, canvas]) {
        expect(text).toContain("document.size.width and document.size.height");
        expect(text).toMatch(/parallel work.*where it waits.*limit where it applies.*stack stages vertically/);
      }
      for (const text of [visuals, catalog, canvas, table]) {
        expect(text).toMatch(/short roles.*exact name or value.*two-column table just below.*one bullet per role after the table.*same role labels in the same order/);
        expect(text).toContain("one check per step in dependency order");
        expect(text).not.toContain("no other typed block or short list fits");
      }
      for (const text of [visuals, tableEntry, canvas, table]) {
        expect(text).toMatch(/lookup and a decision path.*conditions and fallbacks.*structured-table first.*canvas flow using short labels/);
      }
      for (const text of [visuals, catalog, code]) {
        expect(text).toMatch(/If saved settings take effect later.*when they take effect before the first setup step/);
        expect(text).toContain("complete code block readers can copy as is");
        expect(text).toContain("Apply any omissions in the example itself");
        expect(text).toMatch(/small edit.*focused diff.*complete runnable examples.*inline comments.*Annotate output without changing it/);
        expect(text).toMatch(/several short API examples.*group requests first.*responses in the same order.*replies omit IDs.*explain the order/);
        expect(text).toMatch(/limits on where it works.*working example before lookup tables/);
      }
      expect(visuals).toMatch(/number or identifier.*full example first.*one part per bullet in reading order.*exact characters/);
      expect(visuals).toContain("Rebuild useful relationships in a typed visual");
      expect(visuals).toContain("draw a canvas flow");
      expect(visuals).toContain("which setting wins");
      expect(visuals).toContain("what can retry and what stops immediately");
      expect(visuals).toContain("For setup, use two opening sentences");
      expect(visuals).toContain("compact canvas system-map before the steps");
      expect(visuals).toContain("exact flag and value on the branch that sets it");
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
