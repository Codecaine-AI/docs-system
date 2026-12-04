import { describe, expect, it } from "bun:test";
import type { ChartSpec } from "../state";
import { renderChartSvg, type ChartLayout, type SvgNode } from "../render";

function nodes(root: SvgNode): SvgNode[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

function cells(root: SvgNode): SvgNode[] {
  return nodes(root).filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark"));
}

function heatmap(values: (number | null)[][], focal?: string): ChartSpec {
  return {
    chartType: "heatmap",
    title: "Failures",
    summary: "Fridays fail most.",
    focal,
    data: {
      rows: values.map((_, index) => `R${index}`),
      cols: values[0]!.map((_, index) => `C${index}`),
      values,
    },
  };
}

const cellById = (root: SvgNode, id: string) => cells(root).find((cell) => cell.attrs["data-id"] === id)!;

describe("heatmap renderer", () => {
  it("draws one cell per row and column", () => {
    const root = renderChartSvg(heatmap([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]]), { layout: "wide", idPrefix: "h" });
    expect(cells(root).map((cell) => cell.attrs["data-id"])).toEqual([
      "R0:C0", "R0:C1", "R0:C2", "R0:C3",
      "R1:C0", "R1:C1", "R1:C2", "R1:C3",
      "R2:C0", "R2:C1", "R2:C2", "R2:C3",
    ]);
  });

  it("darkens a cell with its value from 0.08 at zero to 1 at the largest value", () => {
    const root = renderChartSvg(heatmap([[0, 5, 10], [2, 8, 4], [1, 1, 1]]), { layout: "narrow", idPrefix: "h" });
    const opacity = (id: string) => Number(cellById(root, id).attrs["fill-opacity"]);
    expect(opacity("R0:C2")).toBe(1);
    expect(opacity("R0:C0")).toBe(0.08);
    // 0.08 + 0.92 * 5 / 10
    expect(opacity("R0:C1")).toBe(0.54);
    const byValue = ["R0:C0", "R2:C0", "R1:C0", "R1:C2", "R0:C1", "R1:C1", "R0:C2"].map(opacity);
    byValue.slice(1).forEach((value, index) => expect(value).toBeGreaterThan(byValue[index]!));
  });

  it("draws a null cell empty, with a dashed edge", () => {
    const root = renderChartSvg(heatmap([[1, null, 3], [4, 5, 6], [7, 8, 9]]), { layout: "wide", idPrefix: "h" });
    const empty = cellById(root, "R0:C1");
    expect(empty.attrs["data-value"]).toBe("null");
    expect(empty.attrs.fill).toBe("none");
    expect(empty.attrs["fill-opacity"]).toBeUndefined();
    expect(String(empty.attrs.stroke)).toStartWith("var(--docs-chart-rule");
    expect(empty.attrs["stroke-dasharray"]).toBeDefined();
  });

  it("paints the focal row in accent and bolds its label", () => {
    const root = renderChartSvg(heatmap([[1, 2, 3], [4, 5, 6], [7, 8, 9]], "R1"), { layout: "wide", idPrefix: "h" });
    for (const cell of cells(root)) {
      const inFocalRow = String(cell.attrs["data-id"]).startsWith("R1:");
      expect([cell.attrs["data-id"], String(cell.attrs.fill).startsWith("var(--docs-chart-accent")]).toEqual([cell.attrs["data-id"], inFocalRow]);
    }
    const rowLabels = nodes(root).filter((node) => node.tag === "text" && typeof node.attrs["data-id"] === "string" && !String(node.attrs["data-id"]).includes(":"));
    expect(rowLabels.map((label) => [label.children[0], String(label.attrs["font-weight"] ?? "normal")])).toEqual([
      ["R0", "normal"],
      ["R1", "600"],
      ["R2", "normal"],
    ]);
  });

  it.each([
    ["narrow", 360],
    ["wide", 720],
  ] as const)("uses a %s viewBox %i wide and only docs tokens for paint", (layout: ChartLayout, width) => {
    const spec = heatmap([[0, 3, null], [9, 12, 1], [4, 2, 7]], "R2");
    const root = renderChartSvg(spec, { layout, idPrefix: "p" });
    expect(String(root.attrs.viewBox).split(" ")[2]).toBe(String(width));
    const paints = nodes(root).flatMap((node) => [node.attrs.fill, node.attrs.stroke].filter((paint) => paint !== undefined && paint !== "none"));
    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) expect(String(paint)).toStartWith("var(--docs-");
  });
});
