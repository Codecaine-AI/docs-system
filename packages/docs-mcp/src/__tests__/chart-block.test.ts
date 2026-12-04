import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHART_TYPES, type DocDocument } from "@codecaine-ai/docs-model";
import { checkStateProps } from "../../../docs-model/src/components/validate";
import { chartLintRules, runLintRules } from "@codecaine-ai/docs-model/lint";
import { createInteractionService } from "../service";

const text = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");

describe("chart block in the docs tools", () => {
  let workspace: string;
  let service: ReturnType<typeof createInteractionService>;
  beforeAll(() => {
    workspace = mkdtempSync(join(tmpdir(), "docs-chart-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "ChartDemo" }));
    writeFileSync(join(docsDir, "doc.json"), JSON.stringify({
      schemaVersion: 1, id: "root-doc", title: "ChartDemo", root: "root",
      blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
    }));
    service = createInteractionService({ watchFs: false, judgmentEngine: null, managed: true, env: { CODECAINE_DOCS_BUILD: "test" } });
  });
  afterAll(async () => {
    await service.close();
    rmSync(workspace, { recursive: true, force: true });
  });

  test("docs_guidance serves one short guide per chartType whose example passes the schema and every chart lint", async () => {
    for (const chartType of CHART_TYPES) {
      const result = await service.call(workspace, "docs_guidance", { topic: `chart-${chartType}` });
      const guidance = String(result.structuredContent?.guidance ?? "");
      expect([chartType, Buffer.byteLength(guidance) < 2_000]).toEqual([chartType, true]);
      for (const heading of ["## Best For", "## Not For", "## Cap and Minimum", "## Data Fields", "## Example"]) {
        expect([chartType, guidance.includes(heading)]).toEqual([chartType, true]);
      }
      const json = /```json\n([\s\S]*?)\n```/.exec(guidance)?.[1];
      const example = JSON.parse(json ?? "null") as Record<string, unknown>;
      expect(example.chartType).toBe(chartType);
      expect(checkStateProps("chart", example)).toEqual([]);
      const doc: DocDocument = {
        schemaVersion: 1, id: "d", root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: ["c"] }, c: { id: "c", type: "chart", props: example, children: [] } },
      };
      expect([chartType, runLintRules(doc, { phase: "complete" }, chartLintRules).findings.map((f) => f.message)]).toEqual([chartType, []]);
    }
  });

  test("a chart over its cap fails the write and docs_check with chart.cap, and pushes the chart card", async () => {
    const projectId = ((await service.call(workspace, "docs_capabilities", {})).structuredContent?.projects as { id: string }[])[0]!.id;
    const taskId = String((await service.call(workspace, "docs_begin", {})).structuredContent!.task_id);
    const created = await service.call(workspace, "docs_create", { project: projectId, path: "10-charts", title: "Charts", expected_absent: true, task_id: taskId });
    const intro = await service.call(workspace, "docs_insert", {
      project: projectId, path: "10-charts", expected_hash: String(created.structuredContent!.hash), parentId: "root", index: 0, type: "paragraph", task_id: taskId,
      markdown: "This page shows weekly saves.",
    });
    expect(intro.structuredContent?.ok).toBe(true);
    const categories = Array.from({ length: 9 }, (_, i) => `W${i + 1}`);
    const inserted = await service.call(workspace, "docs_insert", {
      project: projectId, path: "10-charts", expected_hash: String(intro.structuredContent!.hash), parentId: "root", index: 1, type: "chart", task_id: taskId,
      props: { chartType: "bar", title: "Weekly saves", summary: "Saves rose in week 9.", data: { categories, series: [{ name: "saves", values: categories.map((_, i) => i) }] } },
    });
    expect(inserted.structuredContent?.ok).toBe(false);
    expect(inserted.structuredContent?.issues).toEqual([
      { check: "chart.cap", block: String(inserted.structuredContent!.blockId), problem: "data.categories has 9 items, and the bar cap is 8." },
    ]);
    expect(text(inserted)).toContain("<chart_card>");

    const check = await service.call(workspace, "docs_check", { project: projectId, path: "10-charts", task_id: taskId });
    expect(check.structuredContent?.ok).toBe(false);
    expect(((check.structuredContent?.issues as { check: string }[]) ?? []).map((issue) => issue.check)).toEqual(["chart.cap"]);
  });

  test("a chart write reports every failing field of one rule: both caps, and an empty title and summary", async () => {
    const projectId = ((await service.call(workspace, "docs_capabilities", {})).structuredContent?.projects as { id: string }[])[0]!.id;
    const taskId = String((await service.call(workspace, "docs_begin", {})).structuredContent!.task_id);
    const created = await service.call(workspace, "docs_create", { project: projectId, path: "15-fields", title: "Fields", expected_absent: true, task_id: taskId });
    const intro = await service.call(workspace, "docs_insert", {
      project: projectId, path: "15-fields", expected_hash: String(created.structuredContent!.hash), parentId: "root", index: 0, type: "paragraph", task_id: taskId,
      markdown: "This page compares deploys.",
    });
    const categories = Array.from({ length: 9 }, (_, i) => `W${i + 1}`);
    const overCaps = await service.call(workspace, "docs_insert", {
      project: projectId, path: "15-fields", expected_hash: String(intro.structuredContent!.hash), parentId: "root", index: 1, type: "chart", task_id: taskId,
      props: {
        chartType: "bar", title: "Deploys by week", summary: "Canary leads.",
        data: { categories, series: ["canary", "prod", "beta"].map((name) => ({ name, values: categories.map(() => 1) })) },
      },
    });
    expect(overCaps.structuredContent?.issues).toEqual([{
      check: "chart.cap", block: String(overCaps.structuredContent!.blockId),
      problem: "data.categories has 9 items, and the bar cap is 8. data.series has 3 series, and the bar cap is 2.",
    }]);

    const untitled = await service.call(workspace, "docs_insert", {
      project: projectId, path: "15-fields", expected_hash: String(overCaps.structuredContent!.hash), parentId: "root", index: 2, type: "chart", task_id: taskId,
      props: { chartType: "bar", title: "", summary: "", data: { categories: ["W1", "W2"], series: [{ name: "saves", values: [1, 2] }] } },
    });
    expect(untitled.structuredContent?.issues).toEqual([{
      check: "chart.text", block: String(untitled.structuredContent!.blockId), problem: "title is empty. summary is empty.",
    }]);
  });

  test("a chart write returns its PNG and its focal and id issues, an updateBlock fixes it, and docs_search finds its title", async () => {
    const projectId = ((await service.call(workspace, "docs_capabilities", {})).structuredContent?.projects as { id: string }[])[0]!.id;
    const taskId = String((await service.call(workspace, "docs_begin", {})).structuredContent!.task_id);
    const created = await service.call(workspace, "docs_create", { project: projectId, path: "20-latency", title: "Latency", expected_absent: true, task_id: taskId });
    const intro = await service.call(workspace, "docs_insert", {
      project: projectId, path: "20-latency", expected_hash: String(created.structuredContent!.hash), parentId: "root", index: 0, type: "paragraph", task_id: taskId,
      markdown: "This page tracks build time by stage.",
    });
    const inserted = await service.call(workspace, "docs_insert", {
      project: projectId, path: "20-latency", expected_hash: String(intro.structuredContent!.hash), parentId: "root", index: 1, type: "chart", task_id: taskId,
      props: {
        chartType: "bar", title: "Build time by stage", summary: "Linking takes the longest.", focal: "Package",
        data: { categories: ["Compile", "Link", "Link"], series: [{ name: "seconds", values: [40, 95, 30] }] },
      },
    });
    const blockId = String(inserted.structuredContent!.blockId);
    expect(inserted.structuredContent?.ok).toBe(false);
    expect(((inserted.structuredContent?.issues as { check: string; problem: string }[]) ?? []).map((issue) => [issue.check, issue.problem.split(" ")[0]]).sort()).toEqual([
      ["chart.focal", "focal"],
      ["chart.unique-id", "data.categories[2]"],
    ]);
    expect(inserted.content.filter((item) => item.type === "image")).toHaveLength(1);

    const fixed = await service.call(workspace, "docs_apply_ops", {
      project: projectId, path: "20-latency", expected_hash: String(inserted.structuredContent!.hash), task_id: taskId,
      ops: [{
        type: "updateBlock", blockId,
        props: {
          chartType: "bar", title: "Build time by stage", summary: "Linking takes the longest.", focal: "Link",
          data: { categories: ["Compile", "Link", "Package"], series: [{ name: "seconds", values: [40, 95, 30] }] },
        },
      }],
    });
    expect(fixed.structuredContent?.ok).toBe(true);
    expect(fixed.content.filter((item) => item.type === "image")).toHaveLength(1);
    expect((await service.call(workspace, "docs_check", { project: projectId, path: "20-latency", task_id: taskId })).structuredContent?.ok).toBe(true);

    const search = await service.call(workspace, "docs_search", { project: projectId, query: "Build time by stage" });
    expect(((search.structuredContent?.matches as { path: string }[]) ?? []).map((match) => match.path)).toContain("20-latency");
  });

  test("fixing a legacy chart's title alone does not block on its summary, which was already empty", async () => {
    const legacyProps = { chartType: "bar", title: "", summary: "", data: { categories: ["a", "b"], series: [{ name: "s", values: [1, 2] }] } };
    mkdirSync(join(workspace, "docs", "40-legacy"), { recursive: true });
    writeFileSync(join(workspace, "docs", "40-legacy", "doc.json"), JSON.stringify({
      schemaVersion: 1, id: "legacy-chart", title: "Legacy", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1", "c1"] },
        p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "This page holds an old chart." }], children: [] },
        c1: { id: "c1", type: "chart", props: legacyProps, children: [] },
      },
    }));
    const projectId = ((await service.call(workspace, "docs_capabilities", {})).structuredContent?.projects as { id: string }[])[0]!.id;
    const taskId = String((await service.call(workspace, "docs_begin", {})).structuredContent!.task_id);
    const read = await service.call(workspace, "docs_read", { project: projectId, path: "40-legacy" });
    const fixed = await service.call(workspace, "docs_apply_ops", {
      project: projectId, path: "40-legacy", expected_hash: String(read.structuredContent!.hash), task_id: taskId,
      ops: [{ type: "updateBlock", blockId: "c1", props: { ...legacyProps, title: "Old saves" } }],
    });
    expect(fixed.structuredContent?.ok).toBe(true);
    expect(fixed.structuredContent?.issues ?? []).toEqual([]);
  });

  test("a new chart with the same problem as an unchanged legacy chart is blocked, wherever it sits", async () => {
    const legacyProps = { chartType: "bar", title: "Old saves", summary: "", data: { categories: ["a", "b"], series: [{ name: "s", values: [1, 2] }] } };
    mkdirSync(join(workspace, "docs", "50-twin"), { recursive: true });
    writeFileSync(join(workspace, "docs", "50-twin", "doc.json"), JSON.stringify({
      schemaVersion: 1, id: "twin-chart", title: "Twin", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p1", "old"] },
        p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "This page holds an old chart." }], children: [] },
        old: { id: "old", type: "chart", props: legacyProps, children: [] },
      },
    }));
    const projectId = ((await service.call(workspace, "docs_capabilities", {})).structuredContent?.projects as { id: string }[])[0]!.id;
    const taskId = String((await service.call(workspace, "docs_begin", {})).structuredContent!.task_id);
    const read = await service.call(workspace, "docs_read", { project: projectId, path: "50-twin" });
    const inserted = await service.call(workspace, "docs_insert", {
      project: projectId, path: "50-twin", expected_hash: String(read.structuredContent!.hash), parentId: "root", index: 1, type: "chart", task_id: taskId,
      props: legacyProps,
    });
    expect(inserted.structuredContent?.ok).toBe(false);
    expect(inserted.structuredContent?.issues).toEqual([
      { check: "chart.text", block: String(inserted.structuredContent!.blockId), problem: "summary is empty." },
    ]);
  });
});
