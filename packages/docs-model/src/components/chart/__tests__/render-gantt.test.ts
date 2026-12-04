import { describe, expect, it } from "bun:test";
import type { ChartSpec } from "../state";
import { renderChartSvg, type ChartLayout, type SvgNode } from "../render";

function nodes(root: SvgNode): SvgNode[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

function bars(root: SvgNode): SvgNode[] {
  return nodes(root).filter((node) => String(node.attrs.class ?? "").split(" ").includes("docs-chart-mark"));
}

type Task = { id: string; task: string; phase?: string; start: string; end: string };

function gantt(tasks: Task[], options: { focal?: string; today?: string } = {}): ChartSpec {
  return { chartType: "gantt", title: "Plan", summary: "Build runs long.", focal: options.focal, data: { tasks, today: options.today } };
}

const num = (node: SvgNode, key: string) => Number(node.attrs[key]);

describe("gantt renderer", () => {
  it("puts each bar's ends at its real dates, so uneven durations stay proportional", () => {
    const spec = gantt([
      { id: "a", task: "Align", start: "2026-01-01", end: "2026-01-02" },
      { id: "b", task: "Build", start: "2026-01-02", end: "2026-01-31" },
    ]);
    const [a, b] = bars(renderChartSvg(spec, { layout: "wide", idPrefix: "g" }));
    const total = num(b!, "x") + num(b!, "width") - num(a!, "x");
    // 1 day, then 29 days, out of 30.
    expect(Math.abs(num(a!, "width") - total / 30)).toBeLessThan(0.05);
    expect(Math.abs(num(b!, "x") - num(a!, "x") - total / 30)).toBeLessThan(0.05);
    expect(Math.abs(num(b!, "width") - (total * 29) / 30)).toBeLessThan(0.05);
  });

  it("draws a task whose end is before its start between its two dates", () => {
    const spec = gantt([
      { id: "a", task: "Forward", start: "2026-01-01", end: "2026-01-11" },
      { id: "b", task: "Backward", start: "2026-01-11", end: "2026-01-06" },
    ]);
    const [a, b] = bars(renderChartSvg(spec, { layout: "narrow", idPrefix: "g" }));
    const end = num(a!, "x") + num(a!, "width");
    expect(Math.abs(num(b!, "x") - (num(a!, "x") + end) / 2)).toBeLessThan(0.05);
    expect(Math.abs(num(b!, "x") + num(b!, "width") - end)).toBeLessThan(0.05);
  });

  it("groups tasks under one header per phase, in order of each phase's first task", () => {
    const spec = gantt([
      { id: "t1", task: "Compile", phase: "Build", start: "2026-01-05", end: "2026-01-09" },
      { id: "t2", task: "Scope", phase: "Plan", start: "2026-01-01", end: "2026-01-04" },
      { id: "t3", task: "Link", phase: "Build", start: "2026-01-09", end: "2026-01-12" },
      { id: "t4", task: "Release", phase: "Ship", start: "2026-01-12", end: "2026-01-13" },
    ]);
    const root = renderChartSvg(spec, { layout: "wide", idPrefix: "g" });
    const headers = nodes(root).filter((node) => node.attrs["data-phase"] !== undefined);
    expect(headers.map((header) => header.children[0])).toEqual(["Build", "Plan", "Ship"]);

    const rows = [
      ...headers.map((header) => ({ name: `phase ${header.attrs["data-phase"]}`, y: num(header, "y") })),
      ...bars(root).map((bar) => ({ name: String(bar.attrs["data-id"]), y: num(bar, "y") + num(bar, "height") / 2 })),
    ].sort((p, q) => p.y - q.y);
    expect(rows.map((row) => row.name)).toEqual(["phase Build", "t1", "t3", "phase Plan", "t2", "phase Ship", "t4"]);
  });

  it("draws today's line at its date", () => {
    const spec = gantt([{ id: "a", task: "Build", start: "2026-01-01", end: "2026-01-11" }], { today: "2026-01-06" });
    const root = renderChartSvg(spec, { layout: "wide", idPrefix: "g" });
    const [bar] = bars(root);
    const line = nodes(root).find((node) => node.attrs.class === "docs-chart-today")!.children[0] as SvgNode;
    expect(num(line, "x1")).toBe(num(line, "x2"));
    expect(Math.abs(num(line, "x1") - (num(bar!, "x") + num(bar!, "width") / 2))).toBeLessThan(0.05);
  });

  it("paints only the focal task in accent", () => {
    const spec = gantt(
      [
        { id: "a", task: "Align", start: "2026-01-01", end: "2026-01-03" },
        { id: "b", task: "Build", start: "2026-01-03", end: "2026-01-09" },
        { id: "c", task: "Ship", start: "2026-01-09", end: "2026-01-10" },
      ],
      { focal: "b" },
    );
    const fills = bars(renderChartSvg(spec, { layout: "narrow", idPrefix: "g" })).map((bar) => String(bar.attrs.fill).split(",")[0]);
    expect(fills).toEqual(["var(--docs-chart-ink", "var(--docs-chart-accent", "var(--docs-chart-ink"]);
  });

  it.each([
    ["narrow", 360],
    ["wide", 720],
  ] as const)("uses a %s viewBox %i wide and only docs tokens for paint", (layout: ChartLayout, width) => {
    const spec = gantt(
      [
        { id: "a", task: "Align on scope", phase: "Plan", start: "2026-01-01", end: "2026-01-03" },
        { id: "b", task: "Build", phase: "Build", start: "2026-01-03", end: "2026-02-09" },
      ],
      { focal: "b", today: "2026-01-20" },
    );
    const root = renderChartSvg(spec, { layout, idPrefix: "p" });
    expect(String(root.attrs.viewBox).split(" ")[2]).toBe(String(width));
    const paints = nodes(root).flatMap((node) => [node.attrs.fill, node.attrs.stroke].filter((paint) => paint !== undefined));
    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) expect(String(paint)).toStartWith("var(--docs-");
  });
});
