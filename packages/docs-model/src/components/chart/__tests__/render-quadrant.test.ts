import { describe, expect, it } from "bun:test";
import type { ChartSpec } from "../state";
import { measureChartText, renderChartSvg, type ChartLayout, type SvgNode } from "../render";

function nodes(root: SvgNode): SvgNode[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

function dots(root: SvgNode): SvgNode[] {
  return nodes(root).filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark"));
}

type Item = { id: string; name: string; x: number; y: number };

function quadrant(items: Item[], focal?: string): ChartSpec {
  return {
    chartType: "quadrant",
    title: "Bets",
    summary: "Sync is the best bet.",
    focal,
    data: { xAxis: ["Low effort", "High effort"], yAxis: ["Low impact", "High impact"], items },
  };
}

const num = (node: SvgNode, key: string) => Number(node.attrs[key]);
const plotOf = (root: SvgNode) => {
  const rect = nodes(root).find((node) => node.attrs.class === "docs-chart-plot")!;
  return { x: num(rect, "x"), y: num(rect, "y"), width: num(rect, "width"), height: num(rect, "height") };
};

describe("quadrant renderer", () => {
  it("places each item at x times the plot width and 1 - y times the plot height", () => {
    const items = [
      { id: "a", name: "A", x: 0.1, y: 0.9 },
      { id: "b", name: "B", x: 0.75, y: 0.25 },
      { id: "c", name: "C", x: 0.5, y: 0 },
    ];
    for (const layout of ["narrow", "wide"] as const) {
      const root = renderChartSvg(quadrant(items), { layout, idPrefix: "q" });
      const plot = plotOf(root);
      expect(plot.width).toBe(plot.height);
      dots(root).forEach((dot, index) => {
        const item = items[index]!;
        expect(Math.abs(num(dot, "cx") - (plot.x + item.x * plot.width))).toBeLessThan(0.05);
        expect(Math.abs(num(dot, "cy") - (plot.y + (1 - item.y) * plot.height))).toBeLessThan(0.05);
      });
    }
  });

  it("splits the plot at 0.5 on both axes", () => {
    const root = renderChartSvg(quadrant([{ id: "a", name: "A", x: 0.2, y: 0.2 }]), { layout: "wide", idPrefix: "q" });
    const plot = plotOf(root);
    const [vertical, horizontal] = nodes(root).find((node) => node.attrs.class === "docs-chart-thresholds")!.children as SvgNode[];
    expect(num(vertical!, "x1")).toBe(plot.x + plot.width / 2);
    expect([num(vertical!, "y1"), num(vertical!, "y2")]).toEqual([plot.y, plot.y + plot.height]);
    expect(num(horizontal!, "y1")).toBe(plot.y + plot.height / 2);
    expect([num(horizontal!, "x1"), num(horizontal!, "x2")]).toEqual([plot.x, plot.x + plot.width]);
  });

  it("keeps 12 crowded labels apart and inside the narrow viewBox", () => {
    const names = ["Search", "Sync engine", "Offline mode", "Dark theme", "Export to PDF", "Comments", "Realtime cursors", "Templates", "API keys", "Audit log", "Single sign-on", "Mobile app"];
    const items = names.map((name, index) => ({ id: `i${index}`, name, x: 0.4 + (index % 4) * 0.06, y: 0.4 + Math.floor(index / 4) * 0.06 }));
    const root = renderChartSvg(quadrant(items, "i5"), { layout: "narrow", idPrefix: "q" });
    const height = Number(String(root.attrs.viewBox).split(" ")[3]);
    const labels = nodes(root).filter((node) => node.attrs.class === "docs-chart-item-label");
    expect(labels.length).toBeGreaterThanOrEqual(8);
    expect(labels.some((label) => label.attrs["data-id"] === "i5")).toBe(true);

    const boxes = labels.map((label) => {
      const width = measureChartText(String(label.children[0]), 11, label.attrs["font-weight"] === 600 ? 600 : 400);
      const x = num(label, "x");
      const anchor = label.attrs["text-anchor"];
      const x0 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
      const y = num(label, "y");
      return { x0, x1: x0 + width, y0: y - 9, y1: y + 3 };
    });
    for (const box of boxes) {
      expect(box.x0).toBeGreaterThanOrEqual(0);
      expect(box.x1).toBeLessThanOrEqual(360);
      expect(box.y0).toBeGreaterThanOrEqual(0);
      expect(box.y1).toBeLessThanOrEqual(height);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false);
      }
    }
  });

  it.each([
    ["narrow", 360],
    ["wide", 720],
  ] as const)("uses a %s viewBox %i wide and only docs tokens for paint", (layout: ChartLayout, width) => {
    const spec = quadrant(
      [
        { id: "a", name: "Sync engine", x: 0.2, y: 0.8 },
        { id: "b", name: "Dark theme", x: 0.7, y: 0.3 },
      ],
      "a",
    );
    const root = renderChartSvg(spec, { layout, idPrefix: "p" });
    expect(String(root.attrs.viewBox).split(" ")[2]).toBe(String(width));
    const paints = nodes(root).flatMap((node) => [node.attrs.fill, node.attrs.stroke].filter((paint) => paint !== undefined && paint !== "none"));
    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) expect(String(paint)).toStartWith("var(--docs-");
  });
});
