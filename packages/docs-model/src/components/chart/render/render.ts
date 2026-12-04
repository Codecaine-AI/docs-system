import { parseChartDate, type ChartSpec } from "../state";
import { renderBar } from "./bar";
import type { ChartBody } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_FAMILY, CHART_FONT_SIZE } from "./text";
import { renderTimeline } from "./timeline";

/** The viewBox width of each layout, in units. The height comes from the spec. */
export const CHART_LAYOUTS = { narrow: 360, wide: 720 } as const;
export type ChartLayout = keyof typeof CHART_LAYOUTS;

export type RenderChartOptions = { layout: ChartLayout; idPrefix: string };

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

/** The chart types the renderer draws now. The rest get an empty SVG marked data-unsupported. */
export function isChartTypeRendered(chartType: ChartSpec["chartType"]): boolean {
  return chartType === "bar" || chartType === "timeline";
}

/** A safe id fragment: `idPrefix` with anything but letters, digits, `-` and `_` replaced. */
function idSafe(prefix: string): string {
  const clean = prefix.replace(/[^A-Za-z0-9_-]/g, "-");
  return /^[A-Za-z]/.test(clean) ? clean : `c-${clean}`;
}

/**
 * Draws the chart as an SVG tree, with no DOM. Title, summary, legend and
 * source are not in the SVG: the host draws them as HTML. The SVG carries
 * the title and summary only as its accessible name and description.
 */
export function renderChartSvg(spec: ChartSpec, options: RenderChartOptions): SvgNode {
  const width = CHART_LAYOUTS[options.layout];
  const ctx = { width, idPrefix: options.idPrefix };
  const supported = isChartTypeRendered(spec.chartType);
  let body: ChartBody = { height: EMPTY_HEIGHT, children: [] };
  if (supported && !isChartEmpty(spec)) {
    if (spec.chartType === "bar") body = renderBar(spec, ctx);
    else if (spec.chartType === "timeline") body = renderTimeline(spec, ctx);
  }
  const id = idSafe(options.idPrefix);
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  return svg(
    "svg",
    {
      viewBox: `0 0 ${width} ${Math.ceil(body.height)}`,
      role: "img",
      "aria-labelledby": titleId,
      "aria-describedby": descId,
      class: "docs-chart-svg",
      "data-chart-type": spec.chartType,
      "data-layout": options.layout,
      "data-unsupported": supported ? undefined : "true",
      "font-family": CHART_FONT_FAMILY,
      "font-size": CHART_FONT_SIZE.label,
    },
    [svg("title", { id: titleId }, [spec.title]), svg("desc", { id: descId }, [spec.summary]), ...body.children],
  );
}
