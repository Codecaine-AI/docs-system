import { afterAll, describe, expect, it } from "bun:test";
import { useTableBackend } from "@codecaine-ai/text-measure";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import type { ChartSpec } from "../state";
import { measureChartText, renderChartSvg, svgToString, type SvgNode } from "../render";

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

afterAll(() => useTableBackend());

describe("chart output that must not vary", () => {
  it("draws the same SVG whichever text-measure backend the host switched on", async () => {
    const spec: ChartSpec = {
      chartType: "line",
      title: "Requests by region",
      summary: "Tokyo grew fastest.",
      focal: "東京データセンター",
      data: {
        xType: "category",
        x: ["W1", "W2", "W3", "W4"],
        series: [
          { name: "Mac", values: [3, 4, 5, 6] },
          { name: "東京データセンター", values: [2, 5, 7, 9] },
          { name: "Ångström fjord", values: [1, 2, 2, 3] },
        ],
      },
    };
    const render = () => ["narrow", "wide"].map((layout) => svgToString(renderChartSvg(spec, { layout: layout as "narrow" | "wide", idPrefix: "p" })));
    useTableBackend();
    const withTable = render();
    const widths = () => ["naïve café", "Ångström fjord", "東京データセンター"].map((label) => measureChartText(label));
    const tableWidths = widths();
    await useHarfBuzz();
    // text-measure itself measures "naïve café" 0.25 units narrower under HarfBuzz than under its table.
    expect(widths()).toEqual(tableWidths);
    expect(render()).toEqual(withTable);
  });

  it("gives charts whose block ids differ only in punctuation distinct title ids", () => {
    const spec: ChartSpec = { chartType: "bar", title: "T", summary: "S", data: { categories: ["a"], series: [{ name: "s", values: [1] }] } };
    const titleId = (prefix: string) => String(renderChartSvg(spec, { layout: "wide", idPrefix: prefix }).attrs["aria-labelledby"]);
    expect(titleId("chart-sales.q1-wide")).not.toBe(titleId("chart-sales-q1-wide"));
    expect(titleId("chart-sales-q1-wide")).toBe("chart-sales-q1-wide-title");
  });

  it("labels small values with their digits on the axes and in each mark title", () => {
    const spec: ChartSpec = {
      chartType: "scatter",
      title: "Error rate",
      summary: "Error rate rises with load.",
      data: { points: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, x: n / 10_000, y: (n + 2) / 10_000 })) },
    };
    const svg = renderChartSvg(spec, { layout: "wide", idPrefix: "small" });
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
    const empty = nodes(renderChartSvg(spec, { layout: "wide", idPrefix: "h" })).find((node) => node.attrs["data-value"] === "null")!;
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
    const cells = nodes(renderChartSvg(spec, { layout: "wide", idPrefix: "cap" })).filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark"));
    expect(cells).toHaveLength(27);
  });
});
