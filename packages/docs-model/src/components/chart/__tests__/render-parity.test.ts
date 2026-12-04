import { describe, expect, it } from "bun:test";
import type { ChartSpec } from "../state";
import { measureChartText, renderChartSvg, type SvgNode } from "../render";

function nodes(root: SvgNode): SvgNode[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

const texts = (root: SvgNode, className: string): string[] =>
  nodes(root)
    .filter((node) => node.attrs.class === className)
    .flatMap((group) => group.children.map((child) => (typeof child === "string" ? child : String(child.children[0]))));

const titles = (root: SvgNode): string[] =>
  nodes(root)
    .filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark"))
    .map((mark) => String((mark.children.find((child) => typeof child !== "string" && child.tag === "title") as SvgNode).children[0]));

describe("chart output that must not vary", () => {
  it("names the SVG from its title and summary with no ids, so two charts on one page never share one", () => {
    const spec: ChartSpec = { chartType: "bar", title: "Releases", summary: "Two a week.", data: { categories: ["a"], series: [{ name: "s", values: [1] }] } };
    const svg = renderChartSvg(spec, { layout: "wide" });
    expect([svg.attrs.role, svg.attrs["aria-label"]]).toEqual(["img", "Releases"]);
    const [title, desc] = svg.children as SvgNode[];
    expect([title!.tag, title!.children[0], desc!.tag, desc!.children[0]]).toEqual(["title", "Releases", "desc", "Two a week."]);
    expect(nodes(svg).filter((node) => node.attrs.id !== undefined || node.attrs["aria-labelledby"] !== undefined)).toEqual([]);
  });

  it("gives ticks that differ only past the second decimal their own labels", () => {
    const spec: ChartSpec = {
      chartType: "scatter",
      title: "Drift",
      summary: "Drift stays near 1.",
      data: { points: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, x: n, y: 1 + n / 10_000 })) },
    };
    const yTicks = texts(renderChartSvg(spec, { layout: "wide" }), "docs-chart-ticks");
    expect(yTicks.length).toBeGreaterThan(2);
    expect(new Set(yTicks).size).toBe(yTicks.length);
  });

  it("labels the x axis of a date line that spans seconds", () => {
    const spec: ChartSpec = {
      chartType: "line",
      title: "Latency",
      summary: "Latency climbs within 15 seconds.",
      data: {
        xType: "date",
        x: ["2026-12-04T10:20:00Z", "2026-12-04T10:20:05Z", "2026-12-04T10:20:10Z", "2026-12-04T10:20:15Z"],
        series: [{ name: "p95", values: [10, 12, 15, 19] }],
      },
    };
    for (const layout of ["narrow", "wide"] as const) {
      const labels = texts(renderChartSvg(spec, { layout }), "docs-chart-ticks docs-chart-x-ticks");
      expect([layout, labels.length > 1]).toEqual([layout, true]);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it("keeps narrow focal bar value labels apart and inside the chart", () => {
    const weeks = ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8"];
    const spec: ChartSpec = {
      chartType: "bar",
      title: "Requests",
      summary: "Mac leads every week.",
      focal: "Mac",
      y: { unit: "requests" },
      data: { categories: weeks, series: [{ name: "Mac", values: weeks.map(() => 1000) }, { name: "Linux", values: weeks.map(() => 400) }] },
    };
    const group = nodes(renderChartSvg(spec, { layout: "narrow" })).find((node) => node.attrs.class === "docs-chart-value-labels")!;
    const boxes = (group.children as SvgNode[])
      .map((label) => {
        const half = measureChartText(String(label.children[0]), 11, 600) / 2;
        return { x0: Number(label.attrs.x) - half, x1: Number(label.attrs.x) + half };
      })
      .sort((a, b) => a.x0 - b.x0);
    boxes.forEach((box, index) => {
      expect(box.x0).toBeGreaterThanOrEqual(0);
      expect(box.x1).toBeLessThanOrEqual(360);
      if (index > 0) expect(box.x0).toBeGreaterThanOrEqual(boxes[index - 1]!.x1);
    });
  });

  it("labels small values with their digits on the axes and in each mark title", () => {
    const spec: ChartSpec = {
      chartType: "scatter",
      title: "Error rate",
      summary: "Error rate rises with load.",
      data: { points: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, x: n / 10_000, y: (n + 2) / 10_000 })) },
    };
    const svg = renderChartSvg(spec, { layout: "wide"});
    const yTicks = texts(svg, "docs-chart-ticks");
    expect(yTicks.length).toBeGreaterThan(2);
    expect(new Set(yTicks).size).toBe(yTicks.length);
    expect(yTicks).not.toContain("0.0000");
    expect(titles(svg)[0]).toBe("p1: 0.0001, 0.0003");
  });

  it("lets the whole of a no-data heatmap cell take the pointer, not only its dashed outline", () => {
    const spec: ChartSpec = {
      chartType: "heatmap",
      title: "Findings",
      summary: "One week has no data.",
      data: { rows: ["a", "b", "c"], cols: ["W1", "W2", "W3"], values: [[1, null, 2], [3, 4, 5], [6, 7, 8]] },
    };
    const empty = nodes(renderChartSvg(spec, { layout: "wide"})).find((node) => node.attrs["data-value"] === "null")!;
    expect([empty.attrs.fill, empty.attrs["pointer-events"]]).toEqual(["none", "all"]);
  });

  it("draws every row of a heatmap past its cap, so the cap lint, not the drawing, flags it", () => {
    const rows = Array.from({ length: 9 }, (_, index) => `r${index}`);
    const spec: ChartSpec = {
      chartType: "heatmap",
      title: "Findings",
      summary: "Nine rows, two over the cap.",
      data: { rows, cols: ["a", "b", "c"], values: rows.map((_, index) => [index, index + 1, index + 2]) },
    };
    const cells = nodes(renderChartSvg(spec, { layout: "wide"})).filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark"));
    expect(cells).toHaveLength(27);
  });

  it("labels the x axis of a date line sampled every 100 milliseconds", () => {
    const spec: ChartSpec = {
      chartType: "line",
      title: "Startup",
      summary: "Memory climbs during startup.",
      data: {
        xType: "date",
        x: ["2026-12-04T10:20:00.100Z", "2026-12-04T10:20:00.200Z", "2026-12-04T10:20:00.300Z", "2026-12-04T10:20:00.400Z"],
        series: [{ name: "MB", values: [40, 52, 61, 70] }],
      },
    };
    for (const layout of ["narrow", "wide"] as const) {
      const labels = texts(renderChartSvg(spec, { layout }), "docs-chart-ticks docs-chart-x-ticks");
      expect([layout, labels.length > 1]).toEqual([layout, true]);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it("draws every heatmap value on a page-colored halo, so no cell shade lowers its contrast", () => {
    const spec: ChartSpec = {
      chartType: "heatmap",
      title: "Counts",
      summary: "Counts peak midweek.",
      data: { rows: ["a", "b", "c"], cols: ["W1", "W2", "W3"], values: [[0, 50, 100], [20, 60, 80], [10, 40, 90]] },
    };
    const group = nodes(renderChartSvg(spec, { layout: "wide" })).find((node) => node.attrs.class === "docs-chart-value-labels")!;
    const paints = new Set((group.children as SvgNode[]).map((label) => [label.attrs.fill, label.attrs.stroke, label.attrs["paint-order"]].join(" ")));
    expect([...paints]).toEqual(["var(--docs-chart-muted, #475569) var(--docs-page, #fdfdfd) stroke"]);
  });

  it("draws heatmap columns, Gantt tasks and quadrant items past their caps", () => {
    const count = (spec: ChartSpec) =>
      nodes(renderChartSvg(spec, { layout: "wide" })).filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark")).length;
    const cols = Array.from({ length: 10 }, (_, index) => `c${index}`);
    expect(count({ chartType: "heatmap", title: "H", summary: "S", data: { rows: ["a", "b", "c"], cols, values: [cols.map(() => 1), cols.map(() => 2), cols.map(() => 3)] } })).toBe(30);
    const tasks = Array.from({ length: 14 }, (_, index) => ({ id: `t${index}`, task: `Task ${index}`, start: "2026-12-01", end: `2026-12-${String(index + 2).padStart(2, "0")}` }));
    expect(count({ chartType: "gantt", title: "G", summary: "S", data: { tasks } })).toBe(14);
    const items = Array.from({ length: 13 }, (_, index) => ({ id: `i${index}`, name: `Item ${index}`, x: (index + 1) / 14, y: (index + 1) / 14 }));
    expect(count({ chartType: "quadrant", title: "Q", summary: "S", data: { xAxis: ["Low", "High"], yAxis: ["Low", "High"], items } })).toBe(13);
  });

  it("fits a long Gantt phase header in the label column without cutting it", () => {
    const spec: ChartSpec = {
      chartType: "gantt",
      title: "Plan",
      summary: "Testing runs last.",
      data: { tasks: [{ id: "t1", task: "QA", phase: "Regression testing", start: "2026-12-01", end: "2026-12-05" }] },
    };
    const all = nodes(renderChartSvg(spec, { layout: "wide" })).flatMap((node) => node.children.filter((child): child is string => typeof child === "string"));
    expect(all).toContain("Regression testing");
  });
});
