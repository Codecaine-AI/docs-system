import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";
import { readChartSpec } from "./read";
import { parseChartDate, type ChartSpec, type ChartType } from "./state";

const CHART_DOCS_PATH = "10-system-design/40-block-vocabulary/50-flow-and-diagrams/60-chart";

/** The most UTF-16 code units a chart title may hold. */
export const CHART_TITLE_MAX = 60;

/**
 * Each chart type's caps and minimums, by data field. A chart over a cap
 * still draws, but it stops reading at a glance. `labeled` counts scatter
 * points with a label.
 */
export const CHART_LIMITS = {
  bar: { cap: { categories: 8, series: 2 }, min: {} },
  line: { cap: { x: 12, series: 5 }, min: { x: 4 } },
  scatter: { cap: { points: 30, labeled: 3 }, min: { points: 5 } },
  heatmap: { cap: { rows: 7, cols: 8 }, min: { rows: 3, cols: 3 } },
  timeline: { cap: { events: 15 }, min: {} },
  gantt: { cap: { tasks: 12 }, min: {} },
  quadrant: { cap: { items: 12 }, min: {} },
} as const satisfies Record<ChartType, { cap: Record<string, number>; min: Record<string, number> }>;

type Counted = { field: string; count: number; limit: number; noun?: string };

/** The valid chart specs of a page. A chart that fails its shape checks is refused on write, so lints skip it. */
function charts(blocks: readonly DocBlock[]): { block: DocBlock; spec: ChartSpec }[] {
  return blocks.flatMap((block) => {
    if (block.type !== "chart") return [];
    const read = readChartSpec(block.props);
    return read.ok ? [{ block, spec: read.spec }] : [];
  });
}

/** The counts that a chart type caps, in field order. */
function capCounts(spec: ChartSpec): Counted[] {
  const cap = CHART_LIMITS[spec.chartType].cap as Record<string, number>;
  const at = (field: string, count: number, noun?: string): Counted => ({ field, count, limit: cap[noun ?? field]!, ...(noun ? { noun } : {}) });
  switch (spec.chartType) {
    case "bar":
      return [at("categories", spec.data.categories.length), at("series", spec.data.series.length)];
    case "line":
      return [at("x", spec.data.x.length), at("series", spec.data.series.length)];
    case "scatter":
      return [
        at("points", spec.data.points.length),
        at("points", spec.data.points.filter((point) => (point.label ?? "").trim() !== "").length, "labeled"),
      ];
    case "heatmap":
      return [at("rows", spec.data.rows.length), at("cols", spec.data.cols.length)];
    case "timeline":
      return [at("events", spec.data.events.length)];
    case "gantt":
      return [at("tasks", spec.data.tasks.length)];
    case "quadrant":
      return [at("items", spec.data.items.length)];
  }
}

/**
 * True when a chart holds no data at all, as a new chart does. A blank chart
 * draws its empty state while the author fills it in, so it gets no min
 * finding. Its empty title and summary still fail chart.text.
 */
function isBlank(spec: ChartSpec): boolean {
  switch (spec.chartType) {
    case "bar":
      return spec.data.categories.length === 0 && spec.data.series.length === 0;
    case "line":
      return spec.data.x.length === 0 && spec.data.series.length === 0;
    case "scatter":
      return spec.data.points.length === 0;
    case "heatmap":
      return spec.data.rows.length === 0 && spec.data.cols.length === 0;
    case "timeline":
      return spec.data.events.length === 0;
    case "gantt":
      return spec.data.tasks.length === 0;
    case "quadrant":
      return spec.data.items.length === 0;
  }
}

function minCounts(spec: ChartSpec): Counted[] {
  const min = CHART_LIMITS[spec.chartType].min as Record<string, number>;
  const at = (field: string, count: number): Counted => ({ field, count, limit: min[field]! });
  switch (spec.chartType) {
    case "line":
      return [at("x", spec.data.x.length)];
    case "scatter":
      return [at("points", spec.data.points.length)];
    case "heatmap":
      return [at("rows", spec.data.rows.length), at("cols", spec.data.cols.length)];
    default:
      return [];
  }
}

const items = (count: number, field: string) =>
  field === "series" ? `${count} series` : `${count} ${count === 1 ? "item" : "items"}`;

/**
 * One match per failing field, so the lint baseline knows each field apart:
 * fixing a chart's title never makes its unchanged empty summary look new.
 * The write gate joins the introduced matches of one rule and block into one
 * issue that names every failing field.
 */
function oneMatch(blockId: string, failures: readonly Omit<RuleMatch, "blockId">[]): RuleMatch[] {
  return failures.map((failure) => ({ blockId, ...failure }));
}

export const chartCapRule: LintRule = {
  id: "chart.cap",
  docsPath: CHART_DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The data lists of every chart block, by chart type.",
  exclusions: [],
  suggestion: "Cut the chart to its cap: keep the items that carry the takeaway, or split it into two charts.",
  check({ blocks }) {
    return charts(blocks).flatMap(({ block, spec }) =>
      oneMatch(block.id, capCounts(spec)
        .filter(({ count, limit }) => count > limit)
        .map(({ field, count, limit, noun }) => ({
          field: `props.data.${field}`,
          evidence: `${spec.chartType} ${noun ?? field} ${count}>${limit}`,
          message: noun === "labeled"
            ? `data.${field} has ${count} labeled points, and the ${spec.chartType} cap is ${limit}.`
            : `data.${field} has ${items(count, field)}, and the ${spec.chartType} cap is ${limit}.`,
        }))),
    );
  },
};

export const chartMinRule: LintRule = {
  id: "chart.min",
  docsPath: CHART_DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The data lists of line, scatter and heatmap charts that hold some data.",
  exclusions: ["A blank chart with no data at all, which draws its empty state while the author fills it in"],
  suggestion: "Add data up to the minimum, or show the few values in a structured-table.",
  check({ blocks }) {
    return charts(blocks).flatMap(({ block, spec }) => {
      if (isBlank(spec)) return [];
      return oneMatch(block.id, minCounts(spec)
        .filter(({ count, limit }) => count < limit)
        .map(({ field, count, limit }) => ({
          field: `props.data.${field}`,
          evidence: `${spec.chartType} ${field} ${count}<${limit}`,
          message: `data.${field} has ${items(count, field)}, and the ${spec.chartType} minimum is ${limit}.`,
        })));
    });
  },
};

export const chartTextRule: LintRule = {
  id: "chart.text",
  docsPath: CHART_DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The title, summary and y axis of every chart block.",
  exclusions: [],
  suggestion: `Give the chart a title of ${CHART_TITLE_MAX} characters or fewer and a one-sentence summary with the takeaway. Leave y.min unset on a bar chart.`,
  check({ blocks }) {
    return charts(blocks).flatMap(({ block, spec }) => {
      const failures: Omit<RuleMatch, "blockId">[] = [];
      const add = (field: string, evidence: string, message: string) => failures.push({ field, evidence, message });
      if (spec.title.trim() === "") add("props.title", "empty", "title is empty.");
      else if (spec.title.length > CHART_TITLE_MAX) {
        add("props.title", spec.title, `title has ${spec.title.length} UTF-16 code units, and the cap is ${CHART_TITLE_MAX}.`);
      }
      if (spec.summary.trim() === "") add("props.summary", "empty", "summary is empty.");
      if (spec.chartType === "bar" && spec.y?.min !== undefined) {
        add("props.y.min", String(spec.y.min), `y.min is ${spec.y.min} on a bar chart, and bars always start at 0.`);
      }
      return oneMatch(block.id, failures);
    });
  },
};

/** The lists whose entries must be unique, by chart type, with each entry's key. */
function uniqueLists(spec: ChartSpec): { field: string; keys: readonly (string | number)[]; same?: readonly (string | number)[] }[] {
  switch (spec.chartType) {
    case "bar":
      return [
        { field: "categories", keys: spec.data.categories },
        { field: "series", keys: spec.data.series.map((series) => series.name) },
      ];
    case "line":
      return [
        // Two date strings for one instant, such as 2026-11-01 and 2026-11-01T00:00:00Z, land on one x.
        spec.data.xType === "date"
          ? { field: "x", keys: spec.data.x, same: spec.data.x.map((value) => parseChartDate(String(value))) }
          : { field: "x", keys: spec.data.x },
        { field: "series", keys: spec.data.series.map((series) => series.name) },
      ];
    case "scatter":
      return [{ field: "points", keys: spec.data.points.map((point) => point.id) }];
    case "heatmap":
      return [
        { field: "rows", keys: spec.data.rows },
        { field: "cols", keys: spec.data.cols },
      ];
    case "timeline":
      return [{ field: "events", keys: spec.data.events.map((event) => event.id) }];
    case "gantt":
      return [{ field: "tasks", keys: spec.data.tasks.map((task) => task.id) }];
    case "quadrant":
      return [{ field: "items", keys: spec.data.items.map((item) => item.id) }];
  }
}

/** The part of an entry that holds its key: the entry itself, or its name or id. */
const KEY_SUFFIX: Record<string, string> = { series: ".name", points: ".id", events: ".id", tasks: ".id", items: ".id" };

export const chartUniqueIdRule: LintRule = {
  id: "chart.unique-id",
  docsPath: CHART_DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "Category names, x values, series names, row and column names, and item ids of every chart block.",
  exclusions: [],
  suggestion: "Give each category, x value, series, row, column and item its own name or id.",
  check({ blocks }) {
    return charts(blocks).flatMap(({ block, spec }) =>
      oneMatch(block.id, uniqueLists(spec).flatMap(({ field, keys, same }) => {
        const first = new Map<string | number, number>();
        const matches: Omit<RuleMatch, "blockId">[] = [];
        keys.forEach((key, index) => {
          const identity = same ? same[index]! : key;
          const earlier = first.get(identity);
          if (earlier === undefined) {
            first.set(identity, index);
            return;
          }
          const suffix = KEY_SUFFIX[field] ?? "";
          matches.push({
            field: `props.data.${field}[${index}]${suffix}`,
            evidence: `${field} ${JSON.stringify(key)}`,
            message: `data.${field}[${index}]${suffix} repeats ${JSON.stringify(key)}, which data.${field}[${earlier}]${suffix} already uses.`,
          });
        });
        return matches;
      })),
    );
  },
};

/**
 * What a chart's focal may name, and how a finding says it. It matches what
 * the renderer highlights: a 1-series bar highlights a category, and a bar
 * with 2 or more series highlights a series.
 */
function focalTargets(spec: ChartSpec): { names: ReadonlySet<string>; what: string } {
  switch (spec.chartType) {
    case "bar":
      return spec.data.series.length < 2
        ? { names: new Set(spec.data.categories), what: "a category in data. A bar with 1 series highlights a category" }
        : { names: new Set(spec.data.series.map((series) => series.name)), what: "a series name in data. A bar with 2 or more series highlights a series" };
    case "line":
      return { names: new Set(spec.data.series.map((series) => series.name)), what: "a series name in data" };
    case "heatmap":
      return { names: new Set(spec.data.rows), what: "a row in data" };
    case "scatter":
      return { names: new Set(spec.data.points.map((point) => point.id)), what: "a point id in data" };
    case "timeline":
      return { names: new Set(spec.data.events.map((event) => event.id)), what: "an event id in data" };
    case "gantt":
      return { names: new Set(spec.data.tasks.map((task) => task.id)), what: "a task id in data" };
    case "quadrant":
      return { names: new Set(spec.data.items.map((item) => item.id)), what: "an item id in data" };
  }
}

export const chartFocalRule: LintRule = {
  id: "chart.focal",
  docsPath: CHART_DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "The focal field of every chart block that sets one.",
  exclusions: ["A chart with no focal, which draws every item in the muted color"],
  suggestion: "Set focal to a name in data: a category of a 1-series bar, a series of a bar with 2 or more series, a line series, a heatmap row, or an item id. Or remove focal.",
  check({ blocks }) {
    return charts(blocks).flatMap(({ block, spec }) => {
      const focal = spec.focal;
      if (focal === undefined || focal.trim() === "") return [];
      const { names, what } = focalTargets(spec);
      if (names.has(focal)) return [];
      return [{
        blockId: block.id,
        field: "props.focal",
        evidence: focal,
        message: `focal ${JSON.stringify(focal)} is not ${what}.`,
      }];
    });
  },
};

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const chartDatesRule: LintRule = {
  id: "chart.dates",
  docsPath: CHART_DOCS_PATH,
  severity: "error",
  enforcement: [],
  applicability: "Gantt task dates and today, and the x values of a line chart with xType date.",
  exclusions: [],
  suggestion: "End each task on or after its start, keep today near the task span, and list date x values from oldest to newest.",
  check({ blocks }) {
    return charts(blocks).flatMap(({ block, spec }) => {
      const failures: Omit<RuleMatch, "blockId">[] = [];
      const add = (field: string, evidence: string, message: string) => failures.push({ field, evidence, message });
      if (spec.chartType === "gantt") {
        const spans = spec.data.tasks.map((task) => ({ start: parseChartDate(task.start), end: parseChartDate(task.end) }));
        spec.data.tasks.forEach((task, index) => {
          if (spans[index]!.end < spans[index]!.start) {
            add(
              `props.data.tasks[${index}].end`,
              `${task.start}>${task.end}`,
              `data.tasks[${index}].end (${task.end}) is before data.tasks[${index}].start (${task.start}).`,
            );
          }
        });
        const today = spec.data.today;
        if (today !== undefined && spans.length > 0) {
          const first = Math.min(...spans.map((span) => Math.min(span.start, span.end)));
          const last = Math.max(...spans.map((span) => Math.max(span.start, span.end)));
          const span = last - first;
          const at = parseChartDate(today);
          const outside = at < first ? first - at : at > last ? at - last : 0;
          if (outside > span) {
            add(
              "props.data.today",
              today,
              `data.today (${today}) is ${Math.round(outside / DAY_MS)} days outside the task span ${isoDay(first)} to ${isoDay(last)}, which is longer than the span itself.`,
            );
          }
        }
      }
      if (spec.chartType === "line" && spec.data.xType === "date") {
        const x = spec.data.x as readonly string[];
        for (let index = 1; index < x.length; index++) {
          if (parseChartDate(x[index]!) < parseChartDate(x[index - 1]!)) {
            add(
              `props.data.x[${index}]`,
              `${x[index - 1]}>${x[index]}`,
              `data.x[${index}] (${x[index]}) comes before data.x[${index - 1}] (${x[index - 1]}), so data.x is not in time order.`,
            );
          }
        }
      }
      return oneMatch(block.id, failures);
    });
  },
};

/** The score that splits a quadrant axis in two. */
const QUADRANT_SPLIT = 0.5;

export const chartThresholdRule: LintRule = {
  id: "chart.threshold",
  docsPath: CHART_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The x and y scores of every quadrant chart item.",
  exclusions: [],
  suggestion: "Move the item off 0.5 on that axis, such as to 0.45 or 0.55, so it sits in one quadrant.",
  check({ blocks }) {
    return charts(blocks).flatMap(({ block, spec }) => {
      if (spec.chartType !== "quadrant") return [];
      return oneMatch(block.id, spec.data.items.flatMap((item, index): Omit<RuleMatch, "blockId">[] => {
        const axes = (["x", "y"] as const).filter((axis) => item[axis] === QUADRANT_SPLIT);
        if (axes.length === 0) return [];
        return [{
          field: axes.length === 1 ? `props.data.items[${index}].${axes[0]}` : `props.data.items[${index}]`,
          evidence: `${item.id} ${axes.join(",")}`,
          message: `data.items[${index}] (${item.id}) sits on ${axes.map((axis) => `${axis} ${QUADRANT_SPLIT}`).join(" and ")}, so its quadrant is unclear.`,
        }];
      }));
    });
  },
};

export const chartLintRules: readonly LintRule[] = [
  chartCapRule,
  chartMinRule,
  chartTextRule,
  chartUniqueIdRule,
  chartFocalRule,
  chartDatesRule,
  chartThresholdRule,
];
