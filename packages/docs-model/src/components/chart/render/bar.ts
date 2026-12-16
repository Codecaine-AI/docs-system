import { scaleBand, scaleLinear, type ScaleLinear } from "d3-scale";
import type { BarData, ChartSpec } from "../state";
import { formatValue, r, type ChartBody, type RenderContext } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor, chartSeriesToken, type ChartToken } from "./tokens";

type BarSpec = Extract<ChartSpec, { chartType: "bar" }>;

const TICK_COUNT = 5;
const AXIS_LABEL_ROW = 16;
const VALUE_LABEL_ROW = 16;

/** The value scale: always includes 0, rounded to nice ticks. */
function valueScale(data: BarData): ScaleLinear<number, number> {
  const values = data.series.flatMap((series) => series.values);
  const lo = Math.min(0, ...values);
  let hi = Math.max(0, ...values);
  if (lo === hi) hi = 1;
  return scaleLinear().domain([lo, hi]).nice(TICK_COUNT);
}

type Mark = { category: string; categoryIndex: number; seriesIndex: number; value: number; focal: boolean; fill: ChartToken };

/** Every bar with its color. 1 series: the focal category is accent. 2+ series: the focal series is accent. */
function marks(spec: BarSpec): Mark[] {
  const { categories, series } = spec.data;
  const out: Mark[] = [];
  series.forEach((one, seriesIndex) => {
    categories.forEach((category, categoryIndex) => {
      const focal = series.length === 1 ? spec.focal === category : spec.focal === one.name;
      const base: ChartToken = series.length === 1 ? "ink" : chartSeriesToken(seriesIndex);
      out.push({ category, categoryIndex, seriesIndex, value: one.values[categoryIndex] ?? 0, focal, fill: focal ? "accent" : base });
    });
  });
  return out;
}

function markTitle(spec: BarSpec, mark: Mark): string {
  const seriesName = spec.data.series.length > 1 ? `${spec.data.series[mark.seriesIndex]!.name}, ` : "";
  return `${mark.category}: ${seriesName}${formatValue(mark.value, spec.y)}`;
}

function barRect(spec: BarSpec, mark: Mark, box: { x: number; y: number; width: number; height: number }): SvgNode {
  return svg(
    "rect",
    {
      class: mark.focal ? "docs-chart-mark docs-chart-mark-focal" : "docs-chart-mark",
      x: r(box.x),
      y: r(box.y),
      width: r(Math.max(0, box.width)),
      height: r(Math.max(0, box.height)),
      fill: chartColor(mark.fill),
      "data-id": mark.category,
      "data-series": spec.data.series[mark.seriesIndex]!.name,
      "data-value": mark.value,
      "data-focal": mark.focal ? "true" : "false",
    },
    [svg("title", {}, [markTitle(spec, mark)])],
  );
}

function text(attrs: Record<string, string | number | undefined>, content: string): SvgNode {
  return svg("text", attrs, [content]);
}

export function renderBar(spec: BarSpec, ctx: RenderContext): ChartBody {
  return spec.data.orientation === "horizontal" ? renderHorizontal(spec, ctx) : renderVertical(spec, ctx);
}

function renderVertical(spec: BarSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const narrow = W < 500;
  const y = valueScale(spec.data);
  const ticks = y.ticks(TICK_COUNT);
  const tickFormat = y.tickFormat(TICK_COUNT);
  const tickWidth = Math.max(...ticks.map((tick) => measureChartText(tickFormat(tick), CHART_FONT_SIZE.tick)));

  const top = 8 + (spec.y?.label ? AXIS_LABEL_ROW : 0) + VALUE_LABEL_ROW;
  const plotH = narrow ? 180 : 220;
  const left = Math.max(24, Math.ceil(tickWidth) + 10);
  const right = 8;
  const plotBottom = top + plotH;
  // A negative focal bar puts its value label under the bar, so the category labels move down one row.
  const all = marks(spec);
  const belowRow = all.some((mark) => mark.focal && mark.value < 0) ? VALUE_LABEL_ROW : 0;
  const categoryY = plotBottom + belowRow + 15;
  const height = plotBottom + belowRow + 20 + (spec.x?.label ? AXIS_LABEL_ROW : 0) + 4;
  y.range([plotBottom, top]);

  const seriesCount = spec.data.series.length;
  const x = scaleBand<number>()
    .domain(spec.data.categories.map((_, index) => index))
    .range([left, W - right])
    .paddingInner(seriesCount > 1 ? 0.3 : 0.25)
    .paddingOuter(0.15);
  // Keep a bar group at most 72 units wide, so a wide layout with few categories does not draw slabs.
  if (x.bandwidth() > 72) x.paddingInner(Math.min(0.8, 1 - 72 / x.step()));
  const inner = scaleBand<number>()
    .domain(spec.data.series.map((_, index) => index))
    .range([0, x.bandwidth()])
    .paddingInner(seriesCount > 1 ? 0.08 : 0);

  const children: SvgNode[] = [];
  const zero = y(0);

  const grid = ticks.map((tick) =>
    svg("line", { x1: left, x2: W - right, y1: r(y(tick)), y2: r(y(tick)), stroke: chartColor("rule"), "stroke-width": tick === 0 ? 1.25 : 1 }),
  );
  children.push(svg("g", { class: "docs-chart-grid" }, grid));
  children.push(
    svg(
      "g",
      { class: "docs-chart-ticks", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.tick, "text-anchor": "end" },
      ticks.map((tick) => text({ x: left - 6, y: r(y(tick)), dy: "0.32em" }, tickFormat(tick))),
    ),
  );
  if (spec.y?.label) {
    children.push(
      text({ class: "docs-chart-axis-label", x: 0, y: 8 + 9, fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label }, spec.y.label),
    );
  }

  const bars: SvgNode[] = [];
  const candidates: { mark: Mark; center: number; half: number; y: number; label: string }[] = [];
  for (const mark of all) {
    const bx = x(mark.categoryIndex)! + inner(mark.seriesIndex)!;
    const vy = y(mark.value);
    bars.push(barRect(spec, mark, { x: bx, y: Math.min(vy, zero), width: inner.bandwidth(), height: Math.abs(vy - zero) }));
    if (mark.focal) {
      const label = formatValue(mark.value, spec.y);
      const half = measureChartText(label, CHART_FONT_SIZE.label, 600) / 2;
      // Clamp the label inside the chart, so the last bar's label never runs off the edge.
      const center = Math.min(W - 2 - half, Math.max(2 + half, bx + inner.bandwidth() / 2));
      candidates.push({ mark, center, half, y: mark.value < 0 ? vy + 13 : vy - 5, label });
    }
  }
  // Value labels draw only when no two touch. A whole focal series at 360 units
  // often does not fit: then only the largest value keeps its label, and every
  // bar keeps its value in its title and the workbench tooltip.
  const byX = [...candidates].sort((a, b) => a.center - b.center);
  const fits = byX.every((one, index) => index === 0 || byX[index - 1]!.center + byX[index - 1]!.half + 4 <= one.center - one.half);
  const shown = fits || candidates.length === 0
    ? candidates
    : [candidates.reduce((best, one) => (Math.abs(one.mark.value) > Math.abs(best.mark.value) ? one : best))];
  const valueLabels = shown.map((one) =>
    text(
      { x: r(one.center), y: r(one.y), "data-id": one.mark.category, "data-series": spec.data.series[one.mark.seriesIndex]!.name },
      one.label,
    ),
  );
  children.push(svg("g", { class: "docs-chart-marks" }, bars));

  const labelWidth = x.step() - 4;
  children.push(
    svg(
      "g",
      { class: "docs-chart-categories", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label, "text-anchor": "middle" },
      spec.data.categories.map((category, index) =>
        text({ x: r(x(index)! + x.bandwidth() / 2), y: categoryY }, truncateChartText(category, labelWidth)),
      ),
    ),
  );
  if (spec.x?.label) {
    children.push(
      text(
        { class: "docs-chart-axis-label", x: r((left + W - right) / 2), y: plotBottom + belowRow + 20 + 13, "text-anchor": "middle", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label },
        spec.x.label,
      ),
    );
  }
  if (valueLabels.length > 0) {
    children.push(
      svg(
        "g",
        { class: "docs-chart-value-labels", fill: chartColor("accent"), "font-size": CHART_FONT_SIZE.label, "font-weight": 600, "text-anchor": "middle" },
        valueLabels,
      ),
    );
  }
  return { height, children };
}

function renderHorizontal(spec: BarSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const narrow = W < 500;
  const x = valueScale(spec.data);
  const ticks = x.ticks(narrow ? 4 : TICK_COUNT);
  const tickFormat = x.tickFormat(narrow ? 4 : TICK_COUNT);
  const seriesCount = spec.data.series.length;
  const all = marks(spec);

  const maxLabel = narrow ? 110 : 180;
  const labelColumn = Math.min(maxLabel, Math.max(...spec.data.categories.map((category) => measureChartText(category))));
  // Each category has a full row in a single series. Show its count without
  // a hover, while keeping the accent on the focal category alone.
  const showValue = (mark: Mark) => seriesCount === 1 || mark.focal;
  const labelWidth = (negative: boolean) =>
    Math.max(0, ...all.filter((mark) => showValue(mark) && (mark.value < 0) === negative).map((mark) => measureChartText(formatValue(mark.value, spec.y), CHART_FONT_SIZE.label, 600) + 6));
  // Leave space on both sides for the widest value of each sign.
  const labelEnd = Math.ceil(labelColumn) + 2;
  const left = labelEnd + 8 + Math.ceil(labelWidth(true));
  const right = Math.max(12, Math.ceil(labelWidth(false)) + 4);
  const top = 8 + (spec.x?.label ? AXIS_LABEL_ROW : 0);
  const step = (narrow ? 26 : 30) + (seriesCount > 1 ? 10 * (seriesCount - 1) : 0);
  const plotBottom = top + step * spec.data.categories.length;
  const height = plotBottom + 20 + (spec.y?.label ? AXIS_LABEL_ROW : 0) + 4;
  x.range([left, W - right]);

  const band = scaleBand<number>()
    .domain(spec.data.categories.map((_, index) => index))
    .range([top, plotBottom])
    .paddingInner(0.25)
    .paddingOuter(0.12);
  const inner = scaleBand<number>()
    .domain(spec.data.series.map((_, index) => index))
    .range([0, band.bandwidth()])
    .paddingInner(seriesCount > 1 ? 0.08 : 0);

  const zero = x(0);
  const children: SvgNode[] = [];
  children.push(
    svg(
      "g",
      { class: "docs-chart-grid" },
      ticks.map((tick) =>
        svg("line", { x1: r(x(tick)), x2: r(x(tick)), y1: top, y2: plotBottom, stroke: chartColor("rule"), "stroke-width": tick === 0 ? 1.25 : 1 }),
      ),
    ),
  );
  children.push(
    svg(
      "g",
      { class: "docs-chart-ticks", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.tick, "text-anchor": "middle" },
      ticks.map((tick) => {
        const label = tickFormat(tick);
        const half = measureChartText(label, CHART_FONT_SIZE.tick) / 2;
        return text({ x: r(Math.min(W - half, Math.max(half, x(tick)))), y: plotBottom + 15 }, label);
      }),
    ),
  );

  const bars: SvgNode[] = [];
  const valueLabels: SvgNode[] = [];
  for (const mark of all) {
    const by = band(mark.categoryIndex)! + inner(mark.seriesIndex)!;
    const vx = x(mark.value);
    bars.push(barRect(spec, mark, { x: Math.min(vx, zero), y: by, width: Math.abs(vx - zero), height: inner.bandwidth() }));
    if (showValue(mark)) {
      const before = mark.value < 0;
      valueLabels.push(
        text(
          {
            x: r(before ? vx - 5 : vx + 5), y: r(by + inner.bandwidth() / 2), dy: "0.32em",
            "text-anchor": before ? "end" : "start", fill: mark.focal ? undefined : chartColor("muted"),
            "data-id": mark.category, "data-series": spec.data.series[mark.seriesIndex]!.name,
          },
          formatValue(mark.value, spec.y),
        ),
      );
    }
  }
  children.push(svg("g", { class: "docs-chart-marks" }, bars));
  children.push(
    svg(
      "g",
      { class: "docs-chart-categories", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label, "text-anchor": "end" },
      spec.data.categories.map((category, index) =>
        text({ x: labelEnd, y: r(band(index)! + band.bandwidth() / 2), dy: "0.32em" }, truncateChartText(category, labelColumn)),
      ),
    ),
  );
  if (spec.x?.label) {
    children.push(text({ class: "docs-chart-axis-label", x: 0, y: 8 + 9, fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label }, spec.x.label));
  }
  if (spec.y?.label) {
    children.push(
      text(
        { class: "docs-chart-axis-label", x: r((left + W - right) / 2), y: plotBottom + 20 + 13, "text-anchor": "middle", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label },
        spec.y.label,
      ),
    );
  }
  if (valueLabels.length > 0) {
    children.push(
      svg("g", { class: "docs-chart-value-labels", fill: chartColor("accent"), "font-size": CHART_FONT_SIZE.label, "font-weight": 600 }, valueLabels),
    );
  }
  return { height, children };
}
