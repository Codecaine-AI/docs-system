"use client";

import { describe, expect, it } from "bun:test";
import { emptyStateFor } from "../../index";
import { checkStateProps } from "../../validate";
import { projectChart } from "../agent-view";

const SAVES = {
  chartType: "bar",
  title: "Weekly page saves",
  summary: "Saves rose to 412 in week 6, the week autosave shipped.",
  focal: "W6",
  y: { label: "Saves" },
  data: {
    categories: ["W5", "W6"],
    series: [{ name: "saves", values: [280, 412] }],
  },
};

const paths = (props: Record<string, unknown>) => checkStateProps("chart", props).map((issue) => issue.path);

describe("chart state", () => {
  it("starts blank as an empty bar chart that passes its own schema", () => {
    const blank = emptyStateFor("chart");
    expect(blank).toEqual({ chartType: "bar", title: "", summary: "", data: { categories: [], series: [] } });
    expect(checkStateProps("chart", blank)).toEqual([]);
  });

  it("refuses timeline data on a bar chart and names only bar fields", () => {
    const issues = paths({
      ...SAVES,
      data: { events: [{ id: "e1", date: "2026-12-04", label: "Ship" }] },
    });
    expect(issues).toEqual([
      "$.op.props.data.categories",
      "$.op.props.data.series",
      "$.op.props.data.events",
    ]);
  });

  it("names the one malformed bar value, not the fields of other chart types", () => {
    const issues = paths({ ...SAVES, data: { ...SAVES.data, series: [{ name: "saves", values: [280, "412"] }] } });
    expect(issues).toEqual(["$.op.props.data.series[0].values[1]"]);
  });

  it("gives one finding for an unknown chartType", () => {
    expect(paths({ ...SAVES, chartType: "pie" })).toEqual(["$.op.props.chartType"]);
  });

  it("refuses series values that do not match the categories", () => {
    expect(paths({ ...SAVES, data: { ...SAVES.data, series: [{ name: "saves", values: [280] }] } })).toEqual([
      "$.op.props.data.series[0].values",
    ]);
  });

  it("refuses a timeline date that is not ISO 8601", () => {
    expect(
      paths({
        chartType: "timeline",
        title: "Releases",
        summary: "Three releases in one week.",
        data: { events: [{ id: "r1", date: "Dec 4 2026", label: "v1" }] },
      }),
    ).toEqual(["$.op.props.data.events[0].date"]);
  });

  it("projects a bold title line, the summary and the data as a table", () => {
    expect(projectChart({ id: "c1", type: "chart", props: SAVES, children: [] })).toBe(
      [
        "**Chart: Weekly page saves** (bar, focal W6)",
        "",
        "Saves rose to 412 in week 6, the week autosave shipped.",
        "",
        "| category | saves |",
        "| --- | --- |",
        "| W5 | 280 |",
        "| W6 | 412 |",
      ].join("\n"),
    );
  });

  it("refuses an impossible date in a line x value and in gantt today", () => {
    expect(
      paths({
        chartType: "line",
        title: "Saves",
        summary: "Saves rose.",
        data: { xType: "date", x: ["2026-02-28", "2026-02-30"], series: [{ name: "saves", values: [1, 2] }] },
      }),
    ).toEqual(["$.op.props.data.x[1]"]);
    expect(
      paths({
        chartType: "gantt",
        title: "Plan",
        summary: "Two tasks.",
        data: { tasks: [{ id: "t1", task: "Build", start: "2026-02-01", end: "2026-02-10" }], today: "2026-02-30" },
      }),
    ).toEqual(["$.op.props.data.today"]);
  });
});
