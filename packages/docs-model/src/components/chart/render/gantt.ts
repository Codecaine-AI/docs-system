import { scaleUtc } from "d3-scale";
import { parseChartDate, type ChartSpec } from "../state";
import { r, type ChartBody, type RenderContext } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor } from "./tokens";

type GanttSpec = Extract<ChartSpec, { chartType: "gantt" }>;
type GanttTask = GanttSpec["data"]["tasks"][number];

const DAY = 86_400_000;
const TOP = 8;
/** The row above the plot that holds the "Today" label. */
const TODAY_ROW = 16;
const BAR_HEIGHT = 12;
const PHASE_INDENT = 8;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Same rule as the timeline: a tick's label follows the tick's own alignment. */
function tickLabel(date: Date, spanDays: number, first: boolean): string {
  const month = MONTHS[date.getUTCMonth()]!;
  const year = date.getUTCFullYear();
  const day = date.getUTCDate();
  const midnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0;
  if (midnight && day === 1 && date.getUTCMonth() === 0 && spanDays > 120) return String(year);
  if (midnight && day === 1 && spanDays > 120) return first ? `${month} ${year}` : month;
  if (midnight) return `${month} ${day}`;
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = date.getUTCSeconds();
  return `${month} ${day} ${hh}:${mm}${ss ? `:${String(ss).padStart(2, "0")}` : ""}`;
}

type Tick = { x: number; center: number; text: string };

/**
 * Date ticks whose labels fit side by side: fewer ticks until no two labels
 * touch. d3 jumps from weekly to monthly ticks, so before it falls back to
 * fewer ticks it tries every second and every third tick. Labels stay in
 * [minX, maxX].
 */
function timeTicks(x: ReturnType<typeof scaleUtc<number>>, spanDays: number, minX: number, maxX: number): Tick[] {
  let single: Tick[] = [];
  for (let count = maxX - minX < 400 ? 4 : 8; count >= 1; count--) {
    for (let stride = 1; stride <= 3; stride++) {
      const ticks = x
        .ticks(count)
        .filter((_, index) => index % stride === 0)
        .map((date, index) => {
          const text = tickLabel(date, spanDays, index === 0);
          const half = measureChartText(text, CHART_FONT_SIZE.tick) / 2;
          const px = x(date);
          return { x: px, center: Math.min(maxX - half, Math.max(minX + half, px)), text, half };
        });
      const fits = ticks.every((tick, index) => index === 0 || ticks[index - 1]!.center + ticks[index - 1]!.half + 8 <= tick.center - tick.half);
      if (fits && ticks.length >= 2) return ticks;
      if (fits && single.length === 0) single = ticks;
    }
  }
  return single;
}

type Row = { kind: "phase"; phase: string } | { kind: "task"; task: GanttTask; start: number; end: number };

/**
 * Tasks grouped by phase, in order of each phase's first task, with spec
 * order kept inside a phase. A phase header row comes before each phase's
 * tasks. Tasks with no phase form their own group with no header.
 */
function layoutRows(tasks: readonly GanttTask[]): Row[] {
  const groups = new Map<string | undefined, GanttTask[]>();
  for (const task of tasks) {
    const group = groups.get(task.phase);
    if (group) group.push(task);
    else groups.set(task.phase, [task]);
  }
  const rows: Row[] = [];
  for (const [phase, group] of groups) {
    if (phase !== undefined) rows.push({ kind: "phase", phase });
    for (const task of group) {
      const a = parseChartDate(task.start);
      const b = parseChartDate(task.end);
      // A task that ends before it starts still draws, from the earlier date to the later one.
      rows.push({ kind: "task", task, start: Math.min(a, b), end: Math.max(a, b) });
    }
  }
  return rows;
}

/**
 * One bar per task on a UTC time axis, in a row under its phase header.
 * The focal task is accent. `today` draws a dashed accent line.
 */
export function renderGantt(spec: GanttSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const narrow = W < 500;
  const rows = layoutRows(spec.data.tasks);
  const hasPhases = rows.some((row) => row.kind === "phase");
  const indent = hasPhases ? PHASE_INDENT : 0;

  const today = spec.data.today === undefined ? Number.NaN : parseChartDate(spec.data.today);
  const times = rows.flatMap((row) => (row.kind === "task" ? [row.start, row.end] : [])).filter(Number.isFinite);
  if (Number.isFinite(today)) times.push(today);
  let lo = times.length > 0 ? Math.min(...times) : 0;
  let hi = times.length > 0 ? Math.max(...times) : DAY;
  if (lo === hi) {
    lo -= DAY;
    hi += DAY;
  }

  const maxLabel = narrow ? 110 : 180;
  // Phase headers and the focal task draw at weight 600, so they measure at 600.
  const taskWidths = rows.map((row) =>
    row.kind === "phase"
      ? measureChartText(row.phase, CHART_FONT_SIZE.label, 600)
      : measureChartText(row.task.task, CHART_FONT_SIZE.label, spec.focal === row.task.id ? 600 : 400) + indent,
  );
  const labelColumn = Math.min(maxLabel, Math.max(0, ...taskWidths));
  const plotLeft = Math.ceil(labelColumn) + 12;
  const plotRight = W - 12;
  const x = scaleUtc().domain([new Date(lo), new Date(hi)]).range([plotLeft, plotRight]);

  const rowH = narrow ? 22 : 24;
  const plotTop = TOP + TODAY_ROW;
  const plotBottom = plotTop + rowH * rows.length;
  const tickY = plotBottom + 15;
  const height = plotBottom + 24;

  const ticks = timeTicks(x, (hi - lo) / DAY, plotLeft - 8, W - 2);
  const children: SvgNode[] = [];
  children.push(
    svg(
      "g",
      { class: "docs-chart-grid", stroke: chartColor("rule"), "stroke-width": 1 },
      [
        ...ticks.map((tick) => svg("line", { x1: r(tick.x), x2: r(tick.x), y1: plotTop, y2: plotBottom })),
        svg("line", { x1: plotLeft, x2: plotRight, y1: plotBottom, y2: plotBottom, "stroke-width": 1.25 }),
      ],
    ),
  );
  children.push(
    svg(
      "g",
      { class: "docs-chart-ticks", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.tick, "text-anchor": "middle" },
      ticks.map((tick) => svg("text", { x: r(tick.center), y: tickY }, [tick.text])),
    ),
  );

  const headers: SvgNode[] = [];
  const labels: SvgNode[] = [];
  const bars: SvgNode[] = [];
  rows.forEach((row, index) => {
    const mid = plotTop + index * rowH + rowH / 2;
    if (row.kind === "phase") {
      headers.push(
        svg("text", { x: 0, y: r(mid), dy: "0.32em", "data-phase": row.phase }, [
          truncateChartText(row.phase, plotLeft - 8, CHART_FONT_SIZE.label, 600),
        ]),
      );
      return;
    }
    const { task } = row;
    const focal = spec.focal !== undefined && spec.focal === task.id;
    labels.push(
      svg("text", { x: indent, y: r(mid), dy: "0.32em", "data-id": task.id, "font-weight": focal ? 600 : undefined }, [
        truncateChartText(task.task, labelColumn - indent, CHART_FONT_SIZE.label, focal ? 600 : 400),
      ]),
    );
    if (!Number.isFinite(row.start) || !Number.isFinite(row.end)) return;
    const x0 = x(new Date(row.start));
    const x1 = x(new Date(row.end));
    bars.push(
      svg(
        "rect",
        {
          class: focal ? "docs-chart-mark docs-chart-mark-focal" : "docs-chart-mark",
          x: r(x0),
          y: r(mid - BAR_HEIGHT / 2),
          width: r(Math.max(2, x1 - x0)),
          height: BAR_HEIGHT,
          rx: 2,
          fill: chartColor(focal ? "accent" : "ink"),
          "data-id": task.id,
          "data-value": `${task.start}/${task.end}`,
          "data-focal": focal ? "true" : "false",
        },
        [svg("title", {}, [`${task.phase ? `${task.phase}: ` : ""}${task.task}: ${task.start} to ${task.end}`])],
      ),
    );
  });
  if (headers.length > 0) {
    children.push(
      svg(
        "g",
        { class: "docs-chart-phases", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label, "font-weight": 600 },
        headers,
      ),
    );
  }
  children.push(svg("g", { class: "docs-chart-categories", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label }, labels));
  children.push(svg("g", { class: "docs-chart-marks" }, bars));

  if (Number.isFinite(today)) {
    const tx = x(new Date(today));
    const half = measureChartText("Today", CHART_FONT_SIZE.tick) / 2;
    children.push(
      svg("g", { class: "docs-chart-today", "data-value": spec.data.today }, [
        svg("line", {
          x1: r(tx),
          x2: r(tx),
          y1: plotTop - 2,
          y2: plotBottom,
          stroke: chartColor("accent"),
          "stroke-width": 1.25,
          "stroke-dasharray": "4 3",
        }),
        svg(
          "text",
          {
            x: r(Math.min(plotRight - half, Math.max(plotLeft + half, tx))),
            y: plotTop - 5,
            fill: chartColor("accent"),
            "font-size": CHART_FONT_SIZE.tick,
            "text-anchor": "middle",
          },
          ["Today"],
        ),
      ]),
    );
  }
  return { height, children };
}
