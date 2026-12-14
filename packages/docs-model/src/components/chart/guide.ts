import { BLOCK_CHOICE_GROUPS, type BlockChoiceSubtype } from "../../block-choice";
import { CHART_LIMITS, CHART_TITLE_MAX } from "./lint";
import { CHART_TYPES, type ChartSpec, type ChartType } from "./state";

/**
 * One guide topic per chartType, served by docs_guidance as topic
 * `chart-<chartType>`. Best for and not for come from the block-choice
 * subtype, and the cap and minimum from CHART_LIMITS, so the guide cannot
 * drift from the catalog or the lints. Each example must pass the chart
 * schema and every chart lint.
 */
export interface ChartGuide {
  readonly chartType: ChartType;
  /** The docs_guidance topic, such as `chart-bar`. */
  readonly topic: string;
  readonly title: string;
  readonly covers: string;
  readonly example: ChartSpec;
  /** The served Markdown. */
  readonly text: string;
}

type GuideSource = { title: string; limits: string; fields: readonly string[]; example: ChartSpec };

const L = CHART_LIMITS;

const SOURCES: Record<ChartType, GuideSource> = {
  bar: {
    title: "Bar Chart",
    limits: `Cap ${L.bar.cap.categories} categories and ${L.bar.cap.series} series. No minimum.`,
    fields: [
      "`categories`: string[], one name per bar group, each unique.",
      "`series`: { name, values }[], 1 or 2 series, one number per category.",
      "`orientation`: optional, `vertical` (default) or `horizontal` for long names. With one series, horizontal bars display every value.",
      "`focal`: a category with 1 series, or a series name with 2 series. Leave `y.min` unset: bars start at 0.",
    ],
    example: {
      chartType: "bar",
      title: "Package build time before and after the cache",
      summary: "The remote cache cut each package build by more than half.",
      source: "CI runs in week 48",
      focal: "After cache",
      y: { label: "Build time", unit: "s" },
      data: {
        categories: ["docs-model", "docs-server", "docs-mcp", "docs-workbench"],
        series: [
          { name: "Before cache", values: [142, 96, 121, 188] },
          { name: "After cache", values: [58, 41, 47, 73] },
        ],
      },
    },
  },
  line: {
    title: "Line Chart",
    limits: `Cap ${L.line.cap.x} x values and ${L.line.cap.series} series. Minimum ${L.line.min.x} x values.`,
    fields: [
      "`xType`: `category`, `number` or `date`.",
      "`x`: string[] or number[], each unique. Dates are ISO 8601, oldest first.",
      "`series`: { name, values }[], one value per x value. A null value draws a gap.",
      "`focal`: a series name.",
    ],
    example: {
      chartType: "line",
      title: "Save latency by week",
      summary: "p95 save latency fell from 190 ms to 110 ms after the store rewrite.",
      focal: "p95",
      y: { label: "Latency", unit: "ms" },
      data: {
        xType: "date",
        x: ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09"],
        series: [
          { name: "p50", values: [42, 40, 41, 38, 35, 34] },
          { name: "p95", values: [180, 175, 190, 160, 120, 110] },
        ],
      },
    },
  },
  scatter: {
    title: "Scatter Chart",
    limits: `Cap ${L.scatter.cap.points} points, with a label on ${L.scatter.cap.labeled} points at most. Minimum ${L.scatter.min.points} points.`,
    fields: [
      "`points`: { id, x, y, label? }[], each id unique.",
      "`label`: optional, only on the points the summary names.",
      "`focal`: a point id. Name both measures in `x.label` and `y.label`.",
    ],
    example: {
      chartType: "scatter",
      title: "Page size against first paint",
      summary: "First paint grows with page size, and the API page is the outlier.",
      focal: "api",
      x: { label: "Page size", unit: "KB" },
      y: { label: "First paint", unit: "ms" },
      data: {
        points: [
          { id: "home", x: 120, y: 310 },
          { id: "guide", x: 180, y: 360 },
          { id: "search", x: 210, y: 420 },
          { id: "tree", x: 260, y: 470 },
          { id: "style", x: 300, y: 520 },
          { id: "api", x: 240, y: 910, label: "240 KB, 910 ms" },
        ],
      },
    },
  },
  heatmap: {
    title: "Heatmap",
    limits: `Cap ${L.heatmap.cap.rows} rows and ${L.heatmap.cap.cols} columns. Minimum ${L.heatmap.min.rows} rows and ${L.heatmap.min.cols} columns.`,
    fields: [
      "`rows`: string[], each unique.",
      "`cols`: string[], each unique.",
      "`values`: (number or null)[][], one array per row with one cell per column. Values are 0 or more, and null is no data.",
      "`focal`: a row.",
    ],
    example: {
      chartType: "heatmap",
      title: "Failed saves by weekday and hour",
      summary: "Failed saves peak on Monday mornings, when the nightly sync overlaps the first edits.",
      focal: "Mon",
      data: {
        rows: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        cols: ["08:00", "10:00", "12:00", "14:00"],
        values: [
          [41, 22, 9, 6],
          [12, 10, 8, 7],
          [11, 9, 7, 5],
          [10, 8, 6, 6],
          [9, 7, 5, null],
        ],
      },
    },
  },
  timeline: {
    title: "Timeline Chart",
    limits: `Cap ${L.timeline.cap.events} events. No minimum.`,
    fields: [
      "`events`: { id, date, label, milestone? }[], each id unique.",
      "`date`: ISO 8601, such as 2026-12-04 or 2026-12-04T09:30:00Z.",
      "`milestone`: optional, true for the events that mark a release or a gate.",
      "`focal`: an event id.",
    ],
    example: {
      chartType: "timeline",
      title: "Docs System release train",
      summary: "Version 2.0 shipped on 1 December, two weeks after its release candidate.",
      focal: "v2-0",
      data: {
        events: [
          { id: "v1-8", date: "2026-09-15", label: "1.8", milestone: true },
          { id: "freeze", date: "2026-10-20", label: "Feature freeze" },
          { id: "v1-9", date: "2026-10-27", label: "1.9", milestone: true },
          { id: "rc", date: "2026-11-17", label: "2.0 release candidate" },
          { id: "v2-0", date: "2026-12-01", label: "2.0", milestone: true },
        ],
      },
    },
  },
  gantt: {
    title: "Gantt Chart",
    limits: `Cap ${L.gantt.cap.tasks} tasks. No minimum.`,
    fields: [
      "`tasks`: { id, task, phase?, start, end }[], each id unique. `end` is on or after `start`.",
      "`phase`: optional, groups the tasks of one phase.",
      "`today`: optional ISO date that draws a marker. Keep it inside the task span or near it.",
      "`focal`: a task id.",
    ],
    example: {
      chartType: "gantt",
      title: "Store migration plan",
      summary: "The backfill is the long pole, and cutover starts on 14 December.",
      focal: "backfill",
      data: {
        today: "2026-12-04",
        tasks: [
          { id: "schema", task: "New schema", phase: "Prepare", start: "2026-11-02", end: "2026-11-13" },
          { id: "dual-write", task: "Dual write", phase: "Prepare", start: "2026-11-16", end: "2026-11-27" },
          { id: "backfill", task: "Backfill", phase: "Migrate", start: "2026-11-23", end: "2026-12-11" },
          { id: "verify", task: "Verify counts", phase: "Migrate", start: "2026-12-07", end: "2026-12-11" },
          { id: "cutover", task: "Cutover", phase: "Switch", start: "2026-12-14", end: "2026-12-16" },
        ],
      },
    },
  },
  quadrant: {
    title: "Quadrant Chart",
    limits: `Cap ${L.quadrant.cap.items} items. No minimum.`,
    fields: [
      "`xAxis`, `yAxis`: [low label, high label] for each axis.",
      "`items`: { id, name, x, y }[], each id unique, with x and y from 0 to 1.",
      "Keep each score off 0.5, the line between quadrants.",
      "`focal`: an item id.",
    ],
    example: {
      chartType: "quadrant",
      title: "Backlog by effort and value",
      summary: "Offline drafts is the one high-value item with low effort.",
      focal: "offline",
      data: {
        xAxis: ["Low effort", "High effort"],
        yAxis: ["Low value", "High value"],
        items: [
          { id: "offline", name: "Offline drafts", x: 0.3, y: 0.85 },
          { id: "sso", name: "SSO", x: 0.8, y: 0.75 },
          { id: "themes", name: "More themes", x: 0.2, y: 0.25 },
          { id: "export", name: "DOCX export", x: 0.7, y: 0.3 },
        ],
      },
    },
  },
};

function subtype(chartType: ChartType): BlockChoiceSubtype {
  const entry = BLOCK_CHOICE_GROUPS.flatMap((group) => group.entries).find((candidate) => candidate.block === "chart");
  const found = entry?.subtypes?.find((candidate) => candidate.id === chartType);
  if (!found) throw new Error(`block-choice has no chart subtype ${chartType}.`);
  return found;
}

/** Example JSON with each top-level key and each data key on its own line, and arrays of objects one item per line. */
function formatExample(spec: ChartSpec): string {
  const lines = ["{"];
  const entries = Object.entries(spec);
  entries.forEach(([key, value], index) => {
    const comma = index < entries.length - 1 ? "," : "";
    if (key !== "data") {
      lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)}${comma}`);
      return;
    }
    lines.push(`  "data": {`);
    const fields = Object.entries(value as Record<string, unknown>);
    fields.forEach(([field, fieldValue], fieldIndex) => {
      const fieldComma = fieldIndex < fields.length - 1 ? "," : "";
      if (Array.isArray(fieldValue) && fieldValue.some((item) => typeof item === "object" && item !== null)) {
        lines.push(`    ${JSON.stringify(field)}: [`);
        fieldValue.forEach((item, itemIndex) => lines.push(`      ${JSON.stringify(item)}${itemIndex < fieldValue.length - 1 ? "," : ""}`));
        lines.push(`    ]${fieldComma}`);
      } else {
        lines.push(`    ${JSON.stringify(field)}: ${JSON.stringify(fieldValue)}${fieldComma}`);
      }
    });
    lines.push(`  }${comma}`);
  });
  lines.push("}");
  return lines.join("\n");
}

function renderGuide(chartType: ChartType, source: GuideSource): string {
  const choice = subtype(chartType);
  return [
    `# ${source.title}`,
    "",
    `Set \`chartType\` to \`${chartType}\`. Every chart also takes \`title\` (${CHART_TITLE_MAX} characters or fewer), \`summary\` (one sentence with the takeaway), and optional \`source\`, \`focal\`, \`x\` and \`y\` ({ label, unit, min }).`,
    "",
    "## Best For",
    "",
    `${choice.shape}. ${choice.useWhen}`,
    "",
    "## Not For",
    "",
    choice.notFor ?? "Exact values a reader looks up (use structured-table).",
    "",
    "## Cap and Minimum",
    "",
    `${source.limits} docs_check fails a chart over its cap or under its minimum (chart.cap, chart.min). A chart with no data yet has no minimum.`,
    "",
    "## Data Fields",
    "",
    ...source.fields.map((field) => `- ${field}`),
    "",
    "## Example",
    "",
    "```json",
    formatExample(source.example),
    "```",
  ].join("\n");
}

export const CHART_GUIDES: readonly ChartGuide[] = CHART_TYPES.map((chartType) => {
  const source = SOURCES[chartType];
  return {
    chartType,
    topic: `chart-${chartType}`,
    title: source.title,
    covers: `The ${chartType} chart: best for, not for, cap and minimum, data fields and one worked example.`,
    example: source.example,
    text: renderGuide(chartType, source),
  };
});
