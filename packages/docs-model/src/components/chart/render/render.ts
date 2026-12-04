import { parseChartDate, type ChartAxis, type ChartSpec } from "../state";
import { renderBar } from "./bar";
import { r, type ChartBody } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_FAMILY, CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor, chartSeriesToken, type ChartToken } from "./tokens";
import { renderTimeline } from "./timeline";
import { renderLine } from "./line";
import { renderScatter } from "./scatter";
import { renderHeatmap } from "./heatmap";
import { renderGantt } from "./gantt";
import { renderQuadrant } from "./quadrant";

/** The viewBox width of each layout, in units. The height comes from the spec. */
export const CHART_LAYOUTS = { narrow: 360, wide: 720 } as const;
export type ChartLayout = keyof typeof CHART_LAYOUTS;

export type RenderChartOptions = {
  layout: ChartLayout;
  /**
   * Draw the series legend inside the SVG, below the plot, for a bar or line
   * chart with 2 or more series. For a host with no HTML legend, such as the
   * PNG an agent reads. The viewer draws its own HTML legend and leaves it off.
   */
  legend?: boolean;
};

const EMPTY_HEIGHT = 120;

/** True when the spec has nothing to draw. The viewer then shows its own empty-state text. */
export function isChartEmpty(spec: ChartSpec): boolean {
  switch (spec.chartType) {
    case "bar":
      return spec.data.categories.length === 0 || spec.data.series.length === 0;
    case "timeline":
      return !spec.data.events.some((event) => Number.isFinite(parseChartDate(event.date)));
    case "line":
      return spec.data.x.length === 0 || spec.data.series.length === 0;
    case "scatter":
      return spec.data.points.length === 0;
    case "heatmap":
      return spec.data.rows.length === 0 || spec.data.cols.length === 0;
    case "gantt":
      return spec.data.tasks.length === 0;
    case "quadrant":
      return spec.data.items.length === 0;
  }
}

/** The chart types the renderer draws. Any other value gets an empty SVG marked data-unsupported. */
const RENDERED: ReadonlySet<string> = new Set(["bar", "timeline", "line", "scatter", "heatmap", "gantt", "quadrant"]);
export function isChartTypeRendered(chartType: ChartSpec["chartType"]): boolean {
  return RENDERED.has(chartType);
}

const LEGEND_GAP = 12;
const LEGEND_ROW = 18;
const LEGEND_SWATCH = 10;
const LEGEND_SWATCH_GAP = 6;
const LEGEND_ITEM_GAP = 16;

/** The legend entries, colored as the viewer legend: each series token, and accent for the focal series. */
function legendEntries(spec: ChartSpec): Array<{ name: string; token: ChartToken }> {
  if ((spec.chartType !== "bar" && spec.chartType !== "line") || spec.data.series.length < 2) return [];
  return spec.data.series.map((series, index) => ({
    name: series.name,
    token: spec.focal === series.name ? "accent" : chartSeriesToken(index),
  }));
}

/** The legend as rows of swatch and name, wrapped to the width, starting at `top`. */
function legendBody(spec: ChartSpec, width: number, top: number): ChartBody {
  const entries = legendEntries(spec);
  if (entries.length === 0) return { height: 0, children: [] };
  const size = CHART_FONT_SIZE.label;
  const children: SvgNode[] = [];
  let x = 0;
  let row = 0;
  for (const entry of entries) {
    const name = truncateChartText(entry.name, width - LEGEND_SWATCH - LEGEND_SWATCH_GAP, size);
    const itemWidth = LEGEND_SWATCH + LEGEND_SWATCH_GAP + measureChartText(name, size);
    if (x > 0 && x + itemWidth > width) {
      x = 0;
      row++;
    }
    const y = top + LEGEND_GAP + row * LEGEND_ROW;
    children.push(
      svg("g", { class: "docs-chart-legend-entry", "data-series": entry.name }, [
        svg("rect", { x: r(x), y: y + (LEGEND_ROW - LEGEND_SWATCH) / 2, width: LEGEND_SWATCH, height: LEGEND_SWATCH, rx: 2, fill: chartColor(entry.token) }),
        svg("text", { x: r(x + LEGEND_SWATCH + LEGEND_SWATCH_GAP), y: y + LEGEND_ROW / 2 + 4, fill: chartColor("muted") }, [name]),
      ]),
    );
    x += itemWidth + LEGEND_ITEM_GAP;
  }
  return { height: LEGEND_GAP + (row + 1) * LEGEND_ROW, children: [svg("g", { class: "docs-chart-legend" }, children)] };
}

/**
 * Draws the chart as an SVG tree, with no DOM. Title, summary and source are
 * not in the SVG: the host draws them as HTML. The legend is in the SVG only
 * with `legend: true`. The SVG carries the title and summary only as its
 * accessible name and description.
 */
/**
 * An axis whose unit shows in its title: "Saves (requests)", or the unit
 * alone when the axis has no label. Tick labels stay plain numbers, so the
 * unit must be in the drawn chart, or a PNG reader cannot tell % from counts.
 */
function titledAxis(axis: ChartAxis | undefined): ChartAxis | undefined {
  const unit = axis?.unit?.trim();
  if (!axis || !unit) return axis;
  const label = axis.label?.trim();
  // A label that is already the unit ("ms" with unit "ms") shows once, not as "ms (ms)".
  if (!label || label.toLowerCase() === unit.toLowerCase()) return { ...axis, label: label || unit };
  return { ...axis, label: `${label} (${unit})` };
}

export function renderChartSvg(chart: ChartSpec, options: RenderChartOptions): SvgNode {
  const spec = { ...chart, x: titledAxis(chart.x), y: titledAxis(chart.y) } as ChartSpec;
  const width = CHART_LAYOUTS[options.layout];
  const ctx = { width };
  const supported = isChartTypeRendered(spec.chartType);
  let body: ChartBody = { height: EMPTY_HEIGHT, children: [] };
  if (supported && !isChartEmpty(spec)) {
    switch (spec.chartType) {
      case "bar":
        body = renderBar(spec, ctx);
        break;
      case "timeline":
        body = renderTimeline(spec, ctx);
        break;
      case "line":
        body = renderLine(spec, ctx);
        break;
      case "scatter":
        body = renderScatter(spec, ctx);
        break;
      case "heatmap":
        body = renderHeatmap(spec, ctx);
        break;
      case "gantt":
        body = renderGantt(spec, ctx);
        break;
      case "quadrant":
        body = renderQuadrant(spec, ctx);
        break;
    }
    if (options.legend) {
      const legend = legendBody(spec, width, body.height);
      body = { height: body.height + legend.height, children: [...body.children, ...legend.children] };
    }
  }
  // No ids: a page can hold the same block id twice (the workbench side peek
  // shows a second document), so the SVG names itself with aria-label and
  // its first-child <title>, and SVG-AAM reads the <desc> child as its description.
  return svg(
    "svg",
    {
      viewBox: `0 0 ${width} ${Math.ceil(body.height)}`,
      role: "img",
      "aria-label": spec.title.trim() || "Chart",
      class: "docs-chart-svg",
      "data-chart-type": spec.chartType,
      "data-layout": options.layout,
      "data-unsupported": supported ? undefined : "true",
      "font-family": CHART_FONT_FAMILY,
      "font-size": CHART_FONT_SIZE.label,
    },
    [svg("title", {}, [spec.title]), svg("desc", {}, [spec.summary]), ...body.children],
  );
}
