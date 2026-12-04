// The chart renderer lives in docs-model, which may load only text-measure's
// core entry. This host test switches text-measure to HarfBuzz, as static
// publish does, and checks the chart draws exactly as under the table backend.
import { afterAll, describe, expect, it } from "bun:test";
import type { ChartSpec } from "@codecaine-ai/docs-model";
import { measureChartText, renderChartSvg, svgToString } from "@codecaine-ai/docs-model/chart-render";
import { useTableBackend } from "@codecaine-ai/text-measure";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";

afterAll(() => useTableBackend());

describe("chart text measurement", () => {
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

});
