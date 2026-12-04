import { describe, expect, test } from "bun:test";
import { chartLintRules, runLintRules } from "../../../lint/index";
import { document } from "../../../lint/fixtures";
import { checkStateProps } from "../../validate";

type Props = Record<string, unknown>;

const findings = (props: Props) =>
  runLintRules(document({ id: "c1", type: "chart", props, children: [] }), { phase: "complete" }, chartLintRules)
    .findings.map((f) => ({ ruleId: f.ruleId, severity: f.severity, block: f.blockId, field: f.field, message: f.message }));

const base = { title: "Weekly saves", summary: "Saves rose in week 2." };
const bar = (data: Props, extra: Props = {}) => ({ ...base, chartType: "bar", ...extra, data });
const line = (data: Props, extra: Props = {}) => ({ ...base, chartType: "line", ...extra, data });
const heatmap = (rows: string[], cols: string[], extra: Props = {}) => ({
  ...base, chartType: "heatmap", ...extra, data: { rows, cols, values: rows.map(() => cols.map(() => 1)) },
});
const points = (count: number, labeled = 0) =>
  Array.from({ length: count }, (_, i) => ({ id: `p${i}`, x: i, y: i * 2, ...(i < labeled ? { label: `Point ${i}` } : {}) }));
const names = (count: number, prefix = "W") => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);

const CLEAN: Record<string, Props> = {
  bar: bar({ categories: ["W1", "W2", "W3"], series: [{ name: "saves", values: [3, 9, 4] }] }, { focal: "W2" }),
  line: line({ xType: "number", x: [1, 2, 3, 4], series: [{ name: "p50", values: [5, null, 4, 3] }] }, { focal: "p50" }),
  scatter: { ...base, chartType: "scatter", focal: "p0", data: { points: points(5, 3) } },
  heatmap: heatmap(["Mon", "Tue", "Wed"], ["08", "10", "12"], { focal: "Tue" }),
  timeline: { ...base, chartType: "timeline", focal: "ga", data: { events: [{ id: "rc", date: "2026-11-17", label: "RC" }, { id: "ga", date: "2026-12-01", label: "GA", milestone: true }] } },
  // today is 3 days past the 10-day span: outside, but by less than the span.
  gantt: { ...base, chartType: "gantt", focal: "build", data: { today: "2026-01-14", tasks: [{ id: "plan", task: "Plan", start: "2026-01-01", end: "2026-01-04" }, { id: "build", task: "Build", start: "2026-01-04", end: "2026-01-11" }] } },
  quadrant: { ...base, chartType: "quadrant", focal: "a", data: { xAxis: ["Low effort", "High effort"], yAxis: ["Low value", "High value"], items: [{ id: "a", name: "A", x: 0.2, y: 0.9 }, { id: "b", name: "B", x: 0.51, y: 0.49 }] } },
};

describe("chart lints", () => {
  test.each(Object.entries(CLEAN))("a clean %s chart passes its schema and gives no finding", (_type, props) => {
    expect(checkStateProps("chart", props)).toEqual([]);
    expect(findings(props)).toEqual([]);
  });

  test("a blank chart gives no min finding, and its empty title and summary still fail chart.text", () => {
    const blank = { chartType: "line", title: "", summary: "", data: { xType: "category", x: [], series: [] } };
    expect(findings(blank)).toEqual([
      { ruleId: "chart.text", severity: "error", block: "c1", field: "props.title", message: "title is empty." },
      { ruleId: "chart.text", severity: "error", block: "c1", field: "props.summary", message: "summary is empty." },
    ]);
  });

  // One finding per failing field, in field order, so the lint baseline tells each field apart.
  test.each([
    ["a bar over its category and series caps", bar({ categories: names(9), series: ["s1", "s2", "s3"].map((name) => ({ name, values: names(9).map(() => 1) })) }),
      "chart.cap", [["props.data.categories", "data.categories has 9 items, and the bar cap is 8."], ["props.data.series", "data.series has 3 series, and the bar cap is 2."]]],
    ["a heatmap under both minimums", heatmap(["a", "b"], ["x", "y"]),
      "chart.min", [["props.data.rows", "data.rows has 2 items, and the heatmap minimum is 3."], ["props.data.cols", "data.cols has 2 items, and the heatmap minimum is 3."]]],
    ["a bar that repeats a category and a series name", bar({ categories: ["W1", "W1"], series: [{ name: "s", values: [1, 2] }, { name: "s", values: [3, 4] }] }),
      "chart.unique-id", [
        ["props.data.categories[1]", 'data.categories[1] repeats "W1", which data.categories[0] already uses.'],
        ["props.data.series[1].name", 'data.series[1].name repeats "s", which data.series[0].name already uses.'],
      ]],
  ] as [string, Props, string, [string, string][]][])("%s gives one error per failing field, in order", (_name, props, ruleId, expected) => {
    expect(checkStateProps("chart", props)).toEqual([]);
    expect(findings(props)).toEqual(expected.map(([field, message]) => ({ ruleId, severity: "error", block: "c1", field, message })));
  });

  const BAD: [string, Props, string, string][] = [
    ["bar over its category cap", bar({ categories: names(9), series: [{ name: "saves", values: names(9).map(() => 1) }] }),
      "props.data.categories", "data.categories has 9 items, and the bar cap is 8."],
    ["bar over its series cap", bar({ categories: ["a"], series: ["s1", "s2", "s3"].map((name) => ({ name, values: [1] })) }),
      "props.data.series", "data.series has 3 series, and the bar cap is 2."],
    ["scatter with 4 labeled points", { ...base, chartType: "scatter", data: { points: points(6, 4) } },
      "props.data.points", "data.points has 4 labeled points, and the scatter cap is 3."],
    ["heatmap over its row cap", heatmap(names(8, "r"), ["a", "b", "c"]),
      "props.data.rows", "data.rows has 8 items, and the heatmap cap is 7."],
    ["gantt over its task cap", { ...base, chartType: "gantt", data: { tasks: names(13, "t").map((id) => ({ id, task: id, start: "2026-01-01", end: "2026-01-02" })) } },
      "props.data.tasks", "data.tasks has 13 items, and the gantt cap is 12."],
  ];
  const MIN: [string, Props, string, string][] = [
    ["line under its x minimum", line({ xType: "category", x: ["a", "b", "c"], series: [{ name: "s", values: [1, 2, 3] }] }),
      "props.data.x", "data.x has 3 items, and the line minimum is 4."],
    ["scatter under its point minimum", { ...base, chartType: "scatter", data: { points: points(4) } },
      "props.data.points", "data.points has 4 items, and the scatter minimum is 5."],
    ["heatmap under its column minimum", heatmap(["a", "b", "c"], ["x", "y"]),
      "props.data.cols", "data.cols has 2 items, and the heatmap minimum is 3."],
  ];
  const TEXT: [string, Props, string, string][] = [
    ["empty title", { ...CLEAN.bar, title: "  " }, "props.title", "title is empty."],
    ["61-unit title", { ...CLEAN.bar, title: "x".repeat(61) }, "props.title", "title has 61 UTF-16 code units, and the cap is 60."],
    ["empty summary", { ...CLEAN.bar, summary: "" }, "props.summary", "summary is empty."],
    ["y.min on a bar chart", { ...CLEAN.bar, y: { min: 10 } }, "props.y.min", "y.min is 10 on a bar chart, and bars always start at 0."],
  ];
  const UNIQUE: [string, Props, string, string][] = [
    ["bar repeats a category", bar({ categories: ["W1", "W2", "W2"], series: [{ name: "s", values: [1, 2, 3] }] }),
      "props.data.categories[2]", 'data.categories[2] repeats "W2", which data.categories[1] already uses.'],
    ["line repeats an x value", line({ xType: "number", x: [1, 2, 2, 3], series: [{ name: "s", values: [1, 2, 3, 4] }] }),
      "props.data.x[2]", "data.x[2] repeats 2, which data.x[1] already uses."],
    ["line repeats a series name", line({ xType: "number", x: [1, 2, 3, 4], series: [{ name: "p50", values: [1, 2, 3, 4] }, { name: "p50", values: [1, 2, 3, 4] }] }),
      "props.data.series[1].name", 'data.series[1].name repeats "p50", which data.series[0].name already uses.'],
    ["heatmap repeats a column", heatmap(["a", "b", "c"], ["x", "y", "x"]),
      "props.data.cols[2]", 'data.cols[2] repeats "x", which data.cols[0] already uses.'],
    ["quadrant repeats an item id", { ...CLEAN.quadrant, focal: undefined, data: { ...(CLEAN.quadrant.data as Props), items: [{ id: "a", name: "A", x: 0.2, y: 0.9 }, { id: "a", name: "B", x: 0.8, y: 0.1 }] } },
      "props.data.items[1].id", 'data.items[1].id repeats "a", which data.items[0].id already uses.'],
  ];
  const FOCAL: [string, Props, string, string][] = [
    ["bar focal names nothing", { ...CLEAN.bar, focal: "W9" }, "props.focal", 'focal "W9" is not a category in data. A bar with 1 series highlights a category.'],
    ["1-series bar focal names its series, which the renderer never highlights", { ...CLEAN.bar, focal: "saves" },
      "props.focal", 'focal "saves" is not a category in data. A bar with 1 series highlights a category.'],
    ["2-series bar focal names a category, which the renderer never highlights",
      bar({ categories: ["W1", "W2"], series: [{ name: "canary", values: [1, 2] }, { name: "prod", values: [3, 4] }] }, { focal: "W2" }),
      "props.focal", 'focal "W2" is not a series name in data. A bar with 2 or more series highlights a series.'],
    ["line focal names an x value, not a series", line({ xType: "category", x: ["a", "b", "c", "d"], series: [{ name: "s", values: [1, 2, 3, 4] }] }, { focal: "a" }),
      "props.focal", 'focal "a" is not a series name in data.'],
    ["heatmap focal names a column, not a row", { ...CLEAN.heatmap, focal: "08" }, "props.focal", 'focal "08" is not a row in data.'],
    ["timeline focal names an event label, not its id", { ...CLEAN.timeline, focal: "GA" }, "props.focal", 'focal "GA" is not an event id in data.'],
  ];
  const DATES: [string, Props, string, string][] = [
    ["gantt task ends before it starts", { ...base, chartType: "gantt", data: { tasks: [{ id: "t", task: "T", start: "2026-02-01", end: "2026-01-20" }] } },
      "props.data.tasks[0].end", "data.tasks[0].end (2026-01-20) is before data.tasks[0].start (2026-02-01)."],
    ["gantt today far past the span", { ...CLEAN.gantt, data: { ...(CLEAN.gantt.data as Props), today: "2026-02-01" } },
      "props.data.today", "data.today (2026-02-01) is 21 days outside the task span 2026-01-01 to 2026-01-11, which is longer than the span itself."],
    ["line dates out of time order", line({ xType: "date", x: ["2026-01-05", "2026-01-12", "2026-01-08", "2026-01-19"], series: [{ name: "s", values: [1, 2, 3, 4] }] }),
      "props.data.x[2]", "data.x[2] (2026-01-08) comes before data.x[1] (2026-01-12), so data.x is not in time order."],
  ];

  test.each([
    ...BAD.map((row) => ["chart.cap", ...row] as const),
    ...MIN.map((row) => ["chart.min", ...row] as const),
    ...TEXT.map((row) => ["chart.text", ...row] as const),
    ...UNIQUE.map((row) => ["chart.unique-id", ...row] as const),
    ...FOCAL.map((row) => ["chart.focal", ...row] as const),
    ...DATES.map((row) => ["chart.dates", ...row] as const),
  ])("%s: %s gives one error at its field", (ruleId, _name, props, field, message) => {
    expect(checkStateProps("chart", props)).toEqual([]);
    expect(findings(props)).toEqual([{ ruleId, severity: "error", block: "c1", field, message }]);
  });

  test("chart.threshold warns on a quadrant item that sits on 0.5", () => {
    const props = { ...CLEAN.quadrant, data: { ...(CLEAN.quadrant.data as Props), items: [{ id: "a", name: "A", x: 0.2, y: 0.9 }, { id: "mid", name: "Mid", x: 0.5, y: 0.7 }] } };
    expect(findings(props)).toEqual([{
      ruleId: "chart.threshold", severity: "warning", block: "c1", field: "props.data.items[1].x",
      message: "data.items[1] (mid) sits on x 0.5, so its quadrant is unclear.",
    }]);
  });

  test("two date strings for one instant repeat a line x value", () => {
    const props = line({ xType: "date", x: ["2026-10-01", "2026-11-01", "2026-11-01T00:00:00Z", "2026-12-01"], series: [{ name: "s", values: [1, 2, 3, 4] }] });
    expect(findings(props).map((finding) => [finding.ruleId, finding.field])).toEqual([["chart.unique-id", "props.data.x[2]"]]);
  });
});
