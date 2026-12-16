import { describe, expect, it } from "bun:test";
import { parseChartDate, type ChartSpec } from "../state";
import { measureChartText, renderChartSvg, svgToString, type ChartLayout, type SvgNode } from "../render";

function nodes(root: SvgNode): SvgNode[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

function marks(root: SvgNode): SvgNode[] {
  return nodes(root).filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark"));
}

const num = (node: SvgNode, key: string) => Number(node.attrs[key]);

function bar(values: number[], focal?: string): ChartSpec {
  return {
    chartType: "bar",
    title: "Build time",
    summary: "Link is slowest.",
    focal,
    data: { categories: values.map((_, index) => `C${index}`), series: [{ name: "Time", values }] },
  };
}

function timeline(events: { id: string; date: string; label: string }[]): ChartSpec {
  return { chartType: "timeline", title: "Launch", summary: "Steps.", data: { events } };
}

describe("renderChartSvg", () => {
  it.each(["narrow", "wide"] as const)("labels each horizontal bar in a single series, even without a focal category (%s)", (layout) => {
    const spec = bar([0, 15, 12345]);
    if (spec.chartType !== "bar") throw new Error("Expected bars");
    spec.data.orientation = "horizontal";
    for (const focal of [undefined, "C1"]) {
      const chart = renderChartSvg({ ...spec, focal }, { layout });
      const labels = nodes(chart).find(n => n.attrs.class === "docs-chart-value-labels")?.children as SvgNode[];
      expect(labels?.map(node => [node.attrs["data-id"], node.children[0]])).toEqual([
        ["C0", "0"], ["C1", "15"], ["C2", "12,345"],
      ]);
      const last = labels[2]!;
      expect(num(last, "x") + measureChartText("12,345", 11, 600)).toBeLessThan(layout === "wide" ? 720 : 360);
      expect(marks(chart).filter(node => node.attrs["data-focal"] === "true")).toHaveLength(focal ? 1 : 0);
    }
  });

  it("draws bar heights in proportion to values on one baseline, with only the focal bar in accent", () => {
    const values = [210, 240, 412, 0, 105];
    const rects = marks(renderChartSvg(bar(values, "C2"), { layout: "wide"}));
    expect(rects.map((rect) => rect.attrs["data-id"])).toEqual(["C0", "C1", "C2", "C3", "C4"]);

    const heights = rects.map((rect) => num(rect, "height"));
    const tallest = heights[2]!;
    values.forEach((value, index) => expect(Math.abs(heights[index]! - (tallest * value) / 412)).toBeLessThan(0.5));

    const bottoms = rects.map((rect) => num(rect, "y") + num(rect, "height"));
    bottoms.forEach((bottom) => expect(Math.abs(bottom - bottoms[0]!)).toBeLessThan(0.5));

    expect(rects.map((rect) => rect.attrs["data-focal"])).toEqual(["false", "false", "true", "false", "false"]);
    expect(rects[2]!.attrs.fill).toBe("var(--docs-chart-accent, #d9572b)");
    for (const index of [0, 1, 3, 4]) expect(rects[index]!.attrs.fill).toBe("var(--docs-chart-ink, #64748b)");
  });

  it("draws the legend only on request, colors it as the viewer legend, and wraps long names into rows the height makes room for", () => {
    const grouped = (names: string[], focal?: string): ChartSpec => ({
      chartType: "bar",
      title: "Deploys",
      summary: "Canary leads.",
      focal,
      data: { categories: ["W1", "W2"], series: names.map((name, index) => ({ name, values: [index + 1, index + 2] })) },
    });
    const legend = (spec: ChartSpec, withLegend: boolean) => {
      const root = renderChartSvg(spec, { layout: "wide", legend: withLegend });
      const entries = nodes(root).filter((node) => node.attrs.class === "docs-chart-legend-entry");
      return {
        height: Number(String(root.attrs.viewBox).split(" ")[3]),
        entries: entries.map((entry) => {
          const [swatch, label] = entry.children as SvgNode[];
          return { name: label!.children[0], fill: swatch!.attrs.fill, y: num(swatch!, "y") };
        }),
      };
    };

    const two = grouped(["Canary", "Production"], "Production");
    expect(legend(two, false).entries).toEqual([]);
    const shown = legend(two, true);
    expect(shown.entries.map(({ name, fill }) => [name, fill])).toEqual([
      ["Canary", "var(--docs-chart-series-1, #3b6fb6)"],
      ["Production", "var(--docs-chart-accent, #d9572b)"],
    ]);
    expect(shown.entries[0]!.y).toBe(shown.entries[1]!.y);
    expect(shown.height).toBeGreaterThan(legend(two, false).height);
    expect(legend(grouped(["Only"]), true).entries).toEqual([]);

    const long = legend(grouped(Array.from({ length: 4 }, (_, i) => `docs-server request latency p9${i} in milliseconds`)), true);
    const rows = [...new Set(long.entries.map((entry) => entry.y))];
    expect(rows).toHaveLength(2);
    expect(long.height).toBeGreaterThan(rows[1]! + 10);
  });

  it("draws a negative bar below the zero baseline", () => {
    const [positive, negative] = marks(renderChartSvg(bar([120, -60]), { layout: "narrow"}));
    const baseline = num(positive!, "y") + num(positive!, "height");
    expect(Math.abs(num(negative!, "y") - baseline)).toBeLessThan(0.5);
    expect(num(negative!, "height")).toBeGreaterThan(0);
    expect(Math.abs(num(negative!, "height") - num(positive!, "height") / 2)).toBeLessThan(0.5);
  });

  it("spaces timeline events by real time, so uneven gaps stay uneven", () => {
    const spec = timeline([
      { id: "a", date: "2026-01-01", label: "A" },
      { id: "b", date: "2026-01-02", label: "B" },
      { id: "c", date: "2026-03-01", label: "C" },
    ]);
    const xs = marks(renderChartSvg(spec, { layout: "wide"})).map((dot) => num(dot, "cx"));
    const total = xs[2]! - xs[0]!;
    // 1 day, then 58 days, out of 59.
    expect(Math.abs(xs[1]! - xs[0]! - total / 59)).toBeLessThan(0.5);
    expect(Math.abs(xs[2]! - xs[1]! - (total * 58) / 59)).toBeLessThan(0.5);
  });

  it("keeps dense timeline labels apart and inside the narrow viewBox", () => {
    const spec = timeline([
      { id: "a", date: "2026-03-02", label: "Alpha" },
      { id: "b", date: "2026-03-04", label: "Release candidate with signed installers" },
      { id: "c", date: "2026-03-06", label: "Beta" },
    ]);
    const root = renderChartSvg(spec, { layout: "narrow"});
    const labels = nodes(root).filter((node) => node.attrs.class === "docs-chart-event-label");
    expect(labels.map((label) => String(label.children[0]).length)).toEqual([5, 40, 4]);

    const boxes = labels.map((label) => {
      const width = measureChartText(String(label.children[0]));
      const x = num(label, "x");
      const y = num(label, "y");
      return { x0: x - width / 2, x1: x + width / 2, y0: y - 9, y1: y + 3 };
    });
    for (const box of boxes) {
      expect(box.x0).toBeGreaterThanOrEqual(0);
      expect(box.x1).toBeLessThanOrEqual(360);
      expect(box.y0).toBeGreaterThanOrEqual(0);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
        expect(overlap).toBe(false);
      }
    }
  });

  it.each([
    ["narrow", 360],
    ["wide", 720],
  ] as const)("uses a %s viewBox %i wide and only chart tokens for paint", (layout: ChartLayout, width) => {
    const specs = [
      bar([3, -1, 4], "C2"),
      timeline([
        { id: "a", date: "2026-01-01", label: "A" },
        { id: "b", date: "2026-02-01", label: "B" },
      ]),
    ];
    for (const spec of specs) {
      const root = renderChartSvg(spec, { layout});
      expect(String(root.attrs.viewBox).split(" ")[2]).toBe(String(width));
      const paints = nodes(root).flatMap((node) => [node.attrs.fill, node.attrs.stroke].filter((paint) => paint !== undefined));
      expect(paints.length).toBeGreaterThan(0);
      for (const paint of paints) expect(String(paint).startsWith("var(--docs-chart-")).toBe(true);
    }
  });

  it("escapes <, & and \" in labels when serialized", () => {
    const spec: ChartSpec = {
      chartType: "bar",
      title: "T",
      summary: "S",
      data: { categories: ['A<B & "C"'], series: [{ name: "s", values: [1] }] },
    };
    const markup = svgToString(renderChartSvg(spec, { layout: "wide"}));
    expect(markup).toContain('data-id="A&lt;B &amp; &quot;C&quot;"');
    expect(markup).toContain("<title>A&lt;B &amp; \"C\": 1</title>");
    expect(markup).not.toContain("A<B");
  });
  it.each(["vertical", "horizontal"] as const)("keeps a negative focal value label clear of the category labels (%s)", (orientation) => {
    const spec = bar([100, -100], "C1");
    if (spec.chartType === "bar") spec.data.orientation = orientation;
    const svg = renderChartSvg(spec, { layout: "wide"});
    const textIn = (className: string) =>
      nodes(svg).find((node) => node.attrs.class === className)!.children.filter((child): child is SvgNode => typeof child !== "string");
    const value = textIn("docs-chart-value-labels").find(label => label.attrs["data-id"] === "C1")!;
    const category = textIn("docs-chart-categories")[1]!;
    if (orientation === "vertical") {
      // Two 11-unit text rows on one x must sit a full row apart.
      expect(num(category, "y") - num(value, "y")).toBeGreaterThanOrEqual(12);
    } else {
      // Both end-anchored on one row: the value label must start right of the category label's end.
      const valueStart = num(value, "x") - measureChartText("-100");
      expect(valueStart).toBeGreaterThan(num(category, "x"));
    }
  });

  it("reads a date-time with no offset as UTC, the same as a date", () => {
    // JavaScript reads "2026-03-02T09:30" in the host's local zone; a chart must not move between machines.
    expect(parseChartDate("2026-03-02T09:30")).toBe(Date.UTC(2026, 2, 2, 9, 30));
    expect(parseChartDate("2026-03-02T09:30:00")).toBe(Date.UTC(2026, 2, 2, 9, 30));
    expect(parseChartDate("2026-03-02T09:30:00+02:00")).toBe(Date.UTC(2026, 2, 2, 7, 30));
    expect(parseChartDate("2026-03-02")).toBe(Date.UTC(2026, 2, 2));
    expect(parseChartDate("2026-02-30")).toBeNaN();
  });

  it("gives every timeline tick its own label when all events share one day", () => {
    const svg = renderChartSvg(timeline([{ id: "a", date: "2026-12-31", label: "Cutover" }]), { layout: "wide"});
    const tickGroup = nodes(svg).find((node) => node.attrs.class === "docs-chart-ticks")!;
    const labels = tickGroup.children.map((child) => (typeof child === "string" ? child : String(child.children[0])));
    expect(labels.length).toBeGreaterThan(1);
    expect(new Set(labels).size).toBe(labels.length);
  });
  const tickLabels = (spec: ChartSpec, layout: ChartLayout) => {
    const group = nodes(renderChartSvg(spec, { layout})).find((node) => node.attrs.class === "docs-chart-ticks")!;
    return group.children.map((child) => (typeof child === "string" ? child : String(child.children[0])));
  };

  it.each([
    ["2026-03-02T09:00Z", "2026-03-02T10:00Z"],
    ["2026-03-02", "2026-03-03"],
    ["2026-03-02", "2026-03-05"],
    ["2026-03-02", "2026-03-16"],
    ["2026-01-10", "2026-04-20"],
    ["2026-01-10", "2026-09-01"],
    ["2025-06-01", "2026-12-01"],
    ["2023-01-15", "2026-07-01"],
    ["2014-05-01", "2026-05-01"],
  ])("never gives two neighboring timeline ticks the same label (%s to %s)", (from, to) => {
    const spec = timeline([
      { id: "a", date: from, label: "Start" },
      { id: "b", date: to, label: "End" },
    ]);
    for (const layout of ["narrow", "wide"] as const) {
      const labels = tickLabels(spec, layout);
      expect(labels.length).toBeGreaterThan(1);
      labels.slice(1).forEach((label, index) => expect([layout, labels[index], label]).not.toEqual([layout, label, label]));
    }
  });

  it("names each year once on a timeline that spans three and a half years", () => {
    const labels = tickLabels(
      timeline([
        { id: "a", date: "2023-01-15", label: "Start" },
        { id: "b", date: "2026-07-01", label: "End" },
      ]),
      "wide",
    );
    const years = labels.filter((label) => /^\d{4}$/.test(label));
    expect(years.length).toBeGreaterThan(0);
    expect(new Set(years).size).toBe(years.length);
  });

  it("shows the axis unit in the drawn chart, so % and counts draw differently", () => {
    const withUnit = (unit: string) =>
      svgToString(renderChartSvg({ ...bar([12, 30, 21]), y: { label: "Failures", unit } }, { layout: "wide" }));
    expect(withUnit("%")).toContain(">Failures (%)<");
    expect(withUnit("requests")).toContain(">Failures (requests)<");
    expect(svgToString(renderChartSvg({ ...bar([12, 30, 21]), y: { unit: "ms" } }, { layout: "wide" }))).toContain(">ms<");
    const sameAsUnit = svgToString(renderChartSvg({ ...bar([12, 30, 21]), y: { label: "ms", unit: "ms" } }, { layout: "wide" }));
    expect(sameAsUnit).toContain(">ms<");
    expect(sameAsUnit).not.toContain("ms (ms)");
  });
});
