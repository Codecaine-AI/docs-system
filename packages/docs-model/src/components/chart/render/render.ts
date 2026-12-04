import { parseChartDate, type ChartSpec } from "../state";
import { renderBar } from "./bar";
import type { ChartBody } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_FAMILY, CHART_FONT_SIZE } from "./text";
import { renderTimeline } from "./timeline";
import { renderLine } from "./line";
import { renderScatter } from "./scatter";
import { renderHeatmap } from "./heatmap";
import { renderGantt } from "./gantt";
import { renderQuadrant } from "./quadrant";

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

/** The chart types the renderer draws. Any other value gets an empty SVG marked data-unsupported. */
const RENDERED: ReadonlySet<string> = new Set(["bar", "timeline", "line", "scatter", "heatmap", "gantt", "quadrant"]);
export function isChartTypeRendered(chartType: ChartSpec["chartType"]): boolean {
  return RENDERED.has(chartType);
}

/** FNV-1a over the UTF-16 code units, in base 36: a short, stable fingerprint of a string. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/**
 * A safe id fragment: `idPrefix` with anything but letters, digits, `-` and
 * `_` replaced. A prefix that needed a replacement gets a fingerprint of the
 * original, so block ids such as `sales.q1` and `sales-q1` stay distinct.
 */
function idSafe(prefix: string): string {
  const clean = prefix.replace(/[^A-Za-z0-9_-]/g, "-");
  const unique = clean === prefix ? clean : `${clean}-${fingerprint(prefix)}`;
  return /^[A-Za-z]/.test(unique) ? unique : `c-${unique}`;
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
