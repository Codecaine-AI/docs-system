import { describe, expect, it } from "bun:test";
import type { ChartSpec, LineData } from "../state";
import { renderChartSvg, type ChartLayout, type SvgNode } from "../render";

function nodes(root: SvgNode): SvgNode[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

const hasClass = (node: SvgNode, name: string) => String(node.attrs.class ?? "").split(" ").includes(name);
const marks = (root: SvgNode) => nodes(root).filter((node) => hasClass(node, "docs-chart-mark"));
const paths = (root: SvgNode) => nodes(root).filter((node) => hasClass(node, "docs-chart-line"));
const num = (node: SvgNode, key: string) => Number(node.attrs[key]);

function lineChart(data: LineData, extra: Partial<Omit<Extract<ChartSpec, { chartType: "line" }>, "chartType" | "data">> = {}): ChartSpec {
  return { chartType: "line", title: "Latency", summary: "It rose.", ...extra, data };
}

const render = (spec: ChartSpec, layout: ChartLayout = "wide") => renderChartSvg(spec, { layout, idPrefix: "l" });

describe("renderLine", () => {
  it.each([
    // Gaps of 1 and 8 out of 9.
    ["number", { xType: "number", x: [1, 2, 10] }, [1 / 9, 8 / 9]],
    // Gaps of 1 day and 9 days out of 10.
    ["date", { xType: "date", x: ["2026-03-01", "2026-03-02", "2026-03-11"] }, [1 / 10, 9 / 10]],
    // Categories sit evenly, whatever their names.
    ["category", { xType: "category", x: ["a", "bbbbbbbb", "c"] }, [1 / 2, 1 / 2]],
  ] as const)("spaces %s x values by their real distance", (_, axis, shares) => {
    const spec = lineChart({ ...axis, x: [...axis.x], series: [{ name: "p95", values: [5, 7, 6] }] } as LineData);
    const xs = marks(render(spec)).map((dot) => num(dot, "cx"));
    const total = xs[2]! - xs[0]!;
    expect(total).toBeGreaterThan(400);
    expect(Math.abs(xs[1]! - xs[0]! - total * shares[0])).toBeLessThan(0.5);
    expect(Math.abs(xs[2]! - xs[1]! - total * shares[1])).toBeLessThan(0.5);
  });

  it("breaks the line at a null value and draws no point there", () => {
    const spec = lineChart({ xType: "category", x: ["a", "b", "c", "d", "e"], series: [{ name: "p95", values: [3, 4, null, 5, 6] }] });
    const root = render(spec);
    const d = String(paths(root)[0]!.attrs.d);
    expect(d.match(/M/g)?.length).toBe(2);
    expect(marks(root).map((dot) => dot.attrs["data-id"])).toEqual(["p95:a", "p95:b", "p95:d", "p95:e"]);
  });

  it("draws straight segments only, with no curve commands", () => {
    const spec = lineChart({ xType: "number", x: [1, 2, 4, 8, 16], series: [{ name: "s", values: [1, 9, 2, 8, 3] }] });
    const d = String(paths(render(spec))[0]!.attrs.d);
    expect(d).toMatch(/^M[\d.,\-L]+$/);
    expect(d).not.toMatch(/[CQSA]/i);
  });

  it("strokes the focal series in accent and thicker, and keeps the others in their series colors", () => {
    const spec = lineChart(
      { xType: "category", x: ["a", "b", "c", "d"], series: [{ name: "Web", values: [1, 2, 3, 4] }, { name: "iOS", values: [2, 2, 3, 3] }] },
      { focal: "iOS" },
    );
    const bySeries = new Map(paths(render(spec)).map((path) => [path.attrs["data-series"], path]));
    expect(bySeries.get("iOS")!.attrs.stroke).toBe("var(--docs-chart-accent, #d9572b)");
    expect(bySeries.get("Web")!.attrs.stroke).toBe("var(--docs-chart-series-1, #3b6fb6)");
    expect(num(bySeries.get("iOS")!, "stroke-width")).toBeGreaterThan(num(bySeries.get("Web")!, "stroke-width"));
  });

  it("starts the value axis at y.min when the spec sets it", () => {
    const spec = lineChart({ xType: "category", x: ["a", "b", "c", "d"], series: [{ name: "s", values: [52, 61, 58, 70] }] }, { y: { min: 45 } });
    const root = render(spec);
    const ticks = nodes(root).filter((node) => node.attrs.class === "docs-chart-ticks").flatMap((group) => group.children as SvgNode[]);
    const lowest = ticks.reduce((low, tick) => (num(tick, "y") > num(low, "y") ? tick : low));
    expect(lowest.children[0]).toBe("45");
  });

  it("keeps the series name labels apart when their lines end at the same value", () => {
    const series = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((name) => ({ name, values: [1, 2, 3, 4, 5, 10] }));
    const root = render(lineChart({ xType: "category", x: ["a", "b", "c", "d", "e", "f"], series }), "narrow");
    const ys = nodes(root)
      .filter((node) => node.tag === "text" && node.attrs["data-series"] !== undefined)
      .map((label) => num(label, "y"))
      .sort((a, b) => a - b);
    expect(ys).toHaveLength(5);
    ys.forEach((y, index) => index > 0 && expect(y - ys[index - 1]!).toBeGreaterThanOrEqual(12));
    expect(ys[0]!).toBeGreaterThan(0);
  });

  it.each([
    ["narrow", 360],
    ["wide", 720],
  ] as const)("uses a %s viewBox %i wide and only chart tokens for paint", (layout, width) => {
    const spec = lineChart(
      { xType: "date", x: ["2026-01-01", "2026-02-01", "2026-04-01"], series: [{ name: "Web", values: [1, null, 3] }, { name: "iOS", values: [2, 2, 1] }] },
      { focal: "Web", y: { label: "Users" } },
    );
    const root = render(spec, layout);
    expect(String(root.attrs.viewBox).split(" ")[2]).toBe(String(width));
    // A line path's fill is "none", which paints nothing.
    const paints = nodes(root).flatMap((node) => [node.attrs.fill, node.attrs.stroke].filter((paint) => paint !== undefined && paint !== "none"));
    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) expect(String(paint).startsWith("var(--docs-chart-")).toBe(true);
  });
});
