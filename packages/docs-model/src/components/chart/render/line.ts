import { scaleLinear, scalePoint, scaleUtc, type ScaleLinear } from "d3-scale";
import { line } from "d3-shape";
import { parseChartDate, type ChartSpec } from "../state";
import { formatTicks, formatValue, r, type ChartBody, type RenderContext } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor, chartSeriesToken, type ChartToken } from "./tokens";

type LineSpec = Extract<ChartSpec, { chartType: "line" }>;

const TICK_COUNT = 5;
const AXIS_LABEL_ROW = 16;
/** Space between two x tick labels, and the vertical step between two end labels. */
const TICK_GAP = 8;
const END_LABEL_STEP = 14;
/** The first and last x positions sit this far inside the plot, so a point is never cut by the edge. */
const INSET = 6;
const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The value scale. It starts at y.min when set (or lower, when the data goes
 * below it), else at the nice floor of the data. A line need not start at 0.
 */
function valueScale(spec: LineSpec): { scale: ScaleLinear<number, number>; floor: number | undefined } {
  const values = spec.data.series.flatMap((series) => series.values).filter((value): value is number => value !== null);
  let lo = values.length > 0 ? Math.min(...values) : 0;
  let hi = values.length > 0 ? Math.max(...values) : 1;
  const floor = spec.y?.min !== undefined ? Math.min(spec.y.min, lo) : undefined;
  if (floor !== undefined) lo = floor;
  if (lo === hi) {
    const pad = Math.abs(lo) > 0 ? Math.abs(lo) * 0.1 : 1;
    if (floor === undefined) lo -= pad;
    hi += pad;
  }
  const scale = scaleLinear().domain([lo, hi]).nice(TICK_COUNT);
  if (floor !== undefined) scale.domain([floor, scale.domain()[1]!]);
  return { scale, floor };
}

/** Same rule as the timeline axis: a tick's label follows the tick's own alignment. */
function dateTickLabel(date: Date, spanDays: number, first: boolean): string {
  const month = MONTHS[date.getUTCMonth()]!;
  const year = date.getUTCFullYear();
  const day = date.getUTCDate();
  const midnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0;
  if (midnight && day === 1 && date.getUTCMonth() === 0 && spanDays > 120) return String(year);
  if (midnight && day === 1 && spanDays > 120) return first ? `${month} ${year}` : month;
  if (midnight) return `${month} ${day}`;
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${month} ${day} ${hh}:${mm}`;
}

type Tick = { x: number; center: number; text: string; half: number };

function tick(x: number, text: string, width: number): Tick {
  const half = measureChartText(text, CHART_FONT_SIZE.tick) / 2;
  return { x, center: Math.min(width - 2 - half, Math.max(2 + half, x)), text, half };
}

/** True when no two neighbor labels touch and no two neighbors repeat a label. */
function ticksFit(ticks: readonly Tick[]): boolean {
  return ticks.every((one, index) => {
    if (index === 0) return true;
    const prev = ticks[index - 1]!;
    return prev.text !== one.text && prev.center + prev.half + TICK_GAP <= one.center - one.half;
  });
}

/** The first tick set in `attempts` whose labels fit side by side. */
function firstFit(attempts: Iterable<Tick[]>): Tick[] {
  for (const ticks of attempts) if (ticksFit(ticks)) return ticks;
  return [];
}

type XAxis = { position: (index: number) => number; ticks: Tick[]; text: (index: number) => string };

function xAxis(spec: LineSpec, range: [number, number], width: number): XAxis {
  const { xType, x } = spec.data;
  const narrow = width < 500;
  const maxCount = narrow ? 5 : 9;
  if (xType === "number") {
    const values = x.map(Number);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (lo === hi) [lo, hi] = [lo - 1, hi + 1];
    const scale = scaleLinear().domain([lo, hi]).range(range);
    function* attempts() {
      for (let count = maxCount; count >= 1; count--) {
        const values = scale.ticks(count);
        const labels = formatTicks(values);
        yield values.map((value, index) => tick(scale(value), labels[index]!, width));
      }
    }
    return { position: (index) => scale(values[index]!), ticks: firstFit(attempts()), text: (index) => String(values[index]) };
  }
  if (xType === "date") {
    const times = x.map((value) => parseChartDate(String(value)));
    const finite = times.filter(Number.isFinite);
    let lo = Math.min(...finite);
    let hi = Math.max(...finite);
    if (lo === hi) [lo, hi] = [lo - DAY, hi + DAY];
    const scale = scaleUtc().domain([new Date(lo), new Date(hi)]).range(range);
    const spanDays = (hi - lo) / DAY;
    function* attempts() {
      for (let count = maxCount; count >= 1; count--) {
        yield scale.ticks(count).map((date, index) => tick(scale(date), dateTickLabel(date, spanDays, index === 0), width));
      }
    }
    return {
      position: (index) => (Number.isFinite(times[index]) ? scale(new Date(times[index]!)) : Number.NaN),
      ticks: firstFit(attempts()),
      text: (index) => String(x[index]),
    };
  }
  // Categories: even spacing. Label every k-th category, with the smallest k whose labels fit.
  const labels = x.map((value) => truncateChartText(String(value), narrow ? 80 : 120, CHART_FONT_SIZE.tick));
  const scale = scalePoint<number>().domain(x.map((_, index) => index)).range(range);
  function* attempts() {
    for (let stride = 1; stride <= x.length; stride++) {
      yield labels.flatMap((label, index) => (index % stride === 0 ? [tick(scale(index)!, label, width)] : []));
    }
  }
  return { position: (index) => scale(index)!, ticks: firstFit(attempts()), text: (index) => String(x[index]) };
}

/**
 * Spreads end labels so no two are closer than END_LABEL_STEP, keeping each
 * as near its wanted y as it can and all of them inside [min, max].
 */
function spreadLabels(wanted: readonly number[], min: number, max: number): number[] {
  const order = wanted.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y || a.index - b.index);
  const ys = order.map((item) => Math.min(max, Math.max(min, item.y)));
  for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i]!, ys[i - 1]! + END_LABEL_STEP);
  if (ys.length > 0 && ys[ys.length - 1]! > max) {
    ys[ys.length - 1] = max;
    for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i]!, ys[i + 1]! - END_LABEL_STEP);
  }
  const out = new Array<number>(wanted.length);
  order.forEach((item, rank) => (out[item.index] = ys[rank]!));
  return out;
}

function text(attrs: Record<string, string | number | undefined>, content: string): SvgNode {
  return svg("text", attrs, [content]);
}

export function renderLine(spec: LineSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const narrow = W < 500;
  const { series } = spec.data;
  const multi = series.length > 1;

  const { scale: y, floor } = valueScale(spec);
  const plotH = narrow ? 180 : 220;
  const top = 8 + (spec.y?.label ? AXIS_LABEL_ROW : 0) + 6;
  const plotBottom = top + plotH;
  y.range([plotBottom, top]);
  let yTicks = y.ticks(TICK_COUNT);
  // With y.min set, y.min is the lowest tick. A nice tick too close above it is dropped.
  if (floor !== undefined && yTicks[0] !== floor) yTicks = [floor, ...yTicks.filter((value) => y(value) < y(floor) - 12)];
  const yLabels = formatTicks(yTicks);
  const tickWidth = Math.max(...yLabels.map((label) => measureChartText(label, CHART_FONT_SIZE.tick)));
  const left = Math.max(24, Math.ceil(tickWidth) + 10);

  // 2+ series: the end-label column on the right, as wide as the longest measured name.
  const nameMax = narrow ? 90 : 150;
  const names = series.map((one) => truncateChartText(one.name, nameMax));
  const nameColumn = multi ? Math.ceil(Math.max(...names.map((name) => measureChartText(name, CHART_FONT_SIZE.label, 600)))) : 0;
  const plotRight = W - (multi ? nameColumn + 6 + 6 : 12);

  const x = xAxis(spec, [left + INSET, plotRight - INSET], W);
  const height = plotBottom + 20 + (spec.x?.label ? AXIS_LABEL_ROW : 0) + 4;

  const children: SvgNode[] = [];
  children.push(
    svg(
      "g",
      { class: "docs-chart-grid" },
      yTicks.map((value) => svg("line", { x1: left, x2: r(plotRight), y1: r(y(value)), y2: r(y(value)), stroke: chartColor("rule"), "stroke-width": 1 })),
    ),
  );
  children.push(
    svg(
      "g",
      { class: "docs-chart-ticks", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.tick, "text-anchor": "end" },
      yTicks.map((value, index) => text({ x: left - 6, y: r(y(value)), dy: "0.32em" }, yLabels[index]!)),
    ),
  );
  children.push(
    svg(
      "g",
      { class: "docs-chart-ticks docs-chart-x-ticks", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.tick, "text-anchor": "middle" },
      x.ticks.map((one) => text({ x: r(one.center), y: plotBottom + 15 }, one.text)),
    ),
  );
  if (spec.y?.label) {
    children.push(text({ class: "docs-chart-axis-label", x: 0, y: 8 + 9, fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label }, spec.y.label));
  }
  if (spec.x?.label) {
    children.push(
      text(
        { class: "docs-chart-axis-label", x: r((left + plotRight) / 2), y: plotBottom + 20 + 13, "text-anchor": "middle", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label },
        spec.x.label,
      ),
    );
  }

  const colorOf = (index: number): { token: ChartToken; focal: boolean } => {
    const focal = spec.focal !== undefined && spec.focal === series[index]!.name;
    return { token: focal ? "accent" : multi ? chartSeriesToken(index) : "ink", focal };
  };
  // The focal series draws last, so it sits on top.
  const drawOrder = series.map((_, index) => index).sort((a, b) => Number(colorOf(a).focal) - Number(colorOf(b).focal));

  const lines: SvgNode[] = [];
  const points: SvgNode[] = [];
  for (const index of drawOrder) {
    const one = series[index]!;
    const { token, focal } = colorOf(index);
    const values = spec.data.x.map((_, xi) => one.values[xi] ?? null);
    const defined = (value: number | null, xi: number) => value !== null && Number.isFinite(x.position(xi));
    const d = line<number | null>()
      .defined(defined)
      .x((_, xi) => r(x.position(xi)))
      .y((value) => r(y(value!)))(values);
    lines.push(
      svg("path", {
        class: "docs-chart-line",
        d: d ?? "",
        fill: "none",
        stroke: chartColor(token),
        "stroke-width": focal ? 2.5 : 1.75,
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
        "data-series": one.name,
        "data-focal": focal ? "true" : "false",
      }),
    );
    values.forEach((value, xi) => {
      if (!defined(value, xi)) return;
      const xText = x.text(xi);
      points.push(
        svg(
          "circle",
          {
            class: focal ? "docs-chart-mark docs-chart-mark-focal" : "docs-chart-mark",
            cx: r(x.position(xi)),
            cy: r(y(value!)),
            r: 3,
            fill: chartColor(token),
            "data-id": `${one.name}:${xText}`,
            "data-series": one.name,
            "data-value": value!,
            "data-focal": focal ? "true" : "false",
          },
          [svg("title", {}, [`${multi ? `${one.name}, ` : ""}${xText}: ${formatValue(value!, spec.y)}`])],
        ),
      );
    });
  }
  children.push(svg("g", { class: "docs-chart-lines" }, lines));
  children.push(svg("g", { class: "docs-chart-marks" }, points));

  if (multi) {
    // Each name sits at the height of its series' last value, nudged apart.
    const wanted = series.map((one) => {
      const last = [...one.values].reverse().find((value): value is number => value !== null);
      return last === undefined ? plotBottom : y(last);
    });
    const ys = spreadLabels(wanted, top, plotBottom);
    children.push(
      svg(
        "g",
        { class: "docs-chart-end-labels", "font-size": CHART_FONT_SIZE.label },
        series.map((one, index) => {
          const { token, focal } = colorOf(index);
          return text(
            { x: r(plotRight + 6), y: r(ys[index]!), dy: "0.32em", fill: chartColor(token), "font-weight": 600, "data-series": one.name, "data-focal": focal ? "true" : "false" },
            names[index]!,
          );
        }),
      ),
    );
  }
  return { height, children };
}
