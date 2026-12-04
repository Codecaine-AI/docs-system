import { describe, expect, it } from "bun:test";
import type { ChartSpec, ScatterData } from "../state";
import { measureChartText, renderChartSvg, type ChartLayout, type SvgNode } from "../render";

function nodes(root: SvgNode): SvgNode[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

const hasClass = (node: SvgNode, name: string) => String(node.attrs.class ?? "").split(" ").includes(name);
const marks = (root: SvgNode) => nodes(root).filter((node) => hasClass(node, "docs-chart-mark"));
const num = (node: SvgNode, key: string) => Number(node.attrs[key]);

function scatter(points: ScatterData["points"], focal?: string): ChartSpec {
  return { chartType: "scatter", title: "Cost and speed", summary: "C is best.", focal, data: { points } };
}

const render = (spec: ChartSpec, layout: ChartLayout = "wide") => renderChartSvg(spec, { layout, idPrefix: "s" });

describe("renderScatter", () => {
  it("places points linearly in x and y", () => {
    const points = [
      { id: "a", x: 10, y: 100 },
      { id: "b", x: 20, y: 400 },
      { id: "c", x: 50, y: 200 },
    ];
    const dots = new Map(marks(render(scatter(points))).map((dot) => [dot.attrs["data-id"], dot]));
    const [a, b, c] = ["a", "b", "c"].map((id) => dots.get(id)!);
    // x: 10 to 20 is a quarter of 10 to 50. y: 100 to 200 is a third of 100 to 400, and y grows upward.
    expect(Math.abs((num(b!, "cx") - num(a!, "cx")) / (num(c!, "cx") - num(a!, "cx")) - 1 / 4)).toBeLessThan(0.01);
    expect(Math.abs((num(a!, "cy") - num(c!, "cy")) / (num(a!, "cy") - num(b!, "cy")) - 1 / 3)).toBeLessThan(0.01);
    expect(b!.attrs["data-value"]).toBe("20,400");
  });

  it("draws the focal point in accent at full opacity and the others in ink", () => {
    const points = [
      { id: "a", x: 1, y: 1 },
      { id: "b", x: 2, y: 3 },
    ];
    const dots = new Map(marks(render(scatter(points, "b"))).map((dot) => [dot.attrs["data-id"], dot]));
    expect(dots.get("b")!.attrs.fill).toBe("var(--docs-chart-accent, #d9572b)");
    expect(num(dots.get("b")!, "fill-opacity")).toBe(1);
    expect(dots.get("a")!.attrs.fill).toBe("var(--docs-chart-ink, #64748b)");
    expect(num(dots.get("a")!, "fill-opacity")).toBeLessThan(1);
  });

  it("keeps three crowded point labels apart and inside the narrow viewBox", () => {
    const points = [
      { id: "a", x: 1.2, y: 820, label: "Model A" },
      { id: "b", x: 1.25, y: 815, label: "Model B with a long context window" },
      { id: "c", x: 1.3, y: 805, label: "Model C" },
      { id: "far", x: 3, y: 300 },
    ];
    const root = render(scatter(points, "c"), "narrow");
    const labels = nodes(root).filter((node) => hasClass(node, "docs-chart-point-label"));
    expect(labels.map((label) => label.attrs["data-id"]).sort()).toEqual(["a", "b", "c"]);
    const boxes = labels.map((label) => {
      const weight = label.attrs["font-weight"] === undefined ? 400 : Number(label.attrs["font-weight"]);
      const width = measureChartText(String(label.children[0]), 11, weight);
      return { x0: num(label, "x"), x1: num(label, "x") + width, y0: num(label, "y") - 6, y1: num(label, "y") + 6 };
    });
    for (const box of boxes) {
      expect(box.x0).toBeGreaterThanOrEqual(0);
      expect(box.x1).toBeLessThanOrEqual(360);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [p, q] = [boxes[i]!, boxes[j]!];
        const apart = p.x1 <= q.x0 || q.x1 <= p.x0 || p.y1 <= q.y0 || q.y1 <= p.y0;
        expect(apart).toBe(true);
      }
    }
  });

  it.each([
    ["narrow", 360],
    ["wide", 720],
  ] as const)("uses a %s viewBox %i wide and only chart tokens for paint", (layout, width) => {
    const points = [
      { id: "a", x: 1, y: 5, label: "A" },
      { id: "b", x: 4, y: 2 },
    ];
    const root = render({ ...scatter(points, "a"), x: { label: "Cost" }, y: { label: "Speed" } }, layout);
    expect(String(root.attrs.viewBox).split(" ")[2]).toBe(String(width));
    const paints = nodes(root).flatMap((node) => [node.attrs.fill, node.attrs.stroke].filter((paint) => paint !== undefined));
    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) expect(String(paint).startsWith("var(--docs-chart-")).toBe(true);
  });
});
