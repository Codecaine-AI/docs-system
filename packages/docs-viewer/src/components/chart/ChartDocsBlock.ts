import type { Html } from "@effect/ui/html";
import type { ChartSpec } from "@codecaine-ai/docs-model";
import { CHART_LAYOUTS, isChartEmpty, renderChartSvg, type ChartLayout, type SvgNode } from "@codecaine-ai/docs-model/chart-render";
import type { DocView } from "../../effect-ui/view";

export const CHART_LABEL = "Chart";

export const CHART_AGENT_DESCRIPTION =
  "A chart drawn from props: chartType (bar, line, scatter, heatmap, timeline, gantt, quadrant), title, summary, source, focal, x, y and data, whose shape follows chartType. Edit it with updateBlock.";

/**
 * The chart frame. The renderer draws two fixed SVG layouts, narrow (360
 * units) and wide (720 units), and a container query on the frame shows one.
 * Both come from the spec alone, so the workbench, static publish and PDF
 * export place every mark and label in the same spot. Title, summary, legend
 * and source are HTML outside the SVG, so they wrap at a fixed text size.
 * Every color reads a --docs-chart-* token, then its light literal.
 */
const CHART_STYLE = `
[data-chart]{--chart-ink:var(--docs-chart-ink,#64748b);--chart-muted:var(--docs-chart-muted,#475569);--chart-rule:var(--docs-chart-rule,#e2e8f0);--chart-text:var(--docs-text,#2a2a2a);container-type:inline-size;margin:var(--ds-space-4,16px) 0;font-family:var(--font-tx02,ui-sans-serif,system-ui,sans-serif);color:var(--chart-text)}
[data-chart-title]{margin:0;font-size:var(--ds-font-size-ui-lg,15px);font-weight:var(--ds-font-weight-semibold,600);line-height:1.4;color:var(--docs-ink,#1f1f1f)}
[data-chart-summary]{margin:var(--ds-space-0-5,2px) 0 var(--ds-space-2,8px);font-size:var(--ds-font-size-ui-md,14px);line-height:var(--ds-line-height-ui,1.45);color:var(--chart-muted)}
[data-chart-plot]{display:block;width:100%;max-width:720px}
[data-chart-plot] svg{display:block;width:100%;height:auto;overflow:visible}
[data-chart-plot][data-layout="wide"]{display:none}
@container (min-width: 540px){[data-chart-plot][data-layout="narrow"]{display:none}[data-chart-plot][data-layout="wide"]{display:block}}
[data-chart-legend]{display:flex;flex-wrap:wrap;gap:var(--ds-space-1,4px) var(--ds-space-3,12px);margin:var(--ds-space-1-5,6px) 0 0;padding:0;list-style:none;font-size:var(--ds-font-size-ui-sm,13px);color:var(--chart-muted)}
[data-chart-legend] li{display:inline-flex;align-items:center;gap:var(--ds-space-1-5,6px)}
[data-chart-swatch]{display:inline-block;width:10px;height:10px;border-radius:2px}
[data-chart-source]{margin:var(--ds-space-1-5,6px) 0 0;font-size:var(--ds-font-size-ui-xs,12px);color:var(--chart-muted)}
[data-chart-empty],[data-chart-invalid]{padding:var(--ds-space-3,12px);border:var(--ds-border-width-hairline,1px) dashed var(--chart-rule);border-radius:var(--radius,4px);font-size:var(--ds-font-size-ui-xs,12px);color:var(--chart-muted)}
[data-chart-invalid] code{font-family:var(--docs-font-code,ui-monospace,monospace)}
`;

/**
 * Maps the renderer's pure SVG tree onto Effect UI elements: the root through
 * `h.svg`, which opens the SVG namespace, and every child through `h.el`, as
 * the icon helper does (effect-ui/icon.ts).
 */
function svgChildren<M>(h: Html.H<M>, node: SvgNode): Array<DocView<M>> {
  return node.children.map((child, index) => {
    if (typeof child === "string") return child;
    let builder = h.el(child.tag).key(String(index));
    for (const [name, value] of Object.entries(child.attrs)) builder = builder.attr(name, String(value));
    return builder.children(...svgChildren(h, child));
  });
}

function svgView<M>(h: Html.H<M>, root: SvgNode): DocView<M> {
  const attrs = Object.fromEntries(Object.entries(root.attrs).map(([name, value]) => [name, String(value)]));
  return h.svg.attrs(attrs as never).children(...svgChildren(h, root));
}

type LegendEntry = { name: string; color: string };

const SERIES_COLORS = [
  "var(--docs-chart-series-1,#3b6fb6)",
  "var(--docs-chart-series-2,#8a6d3b)",
  "var(--docs-chart-series-3,#3f8f6b)",
  "var(--docs-chart-series-4,#8b5fbf)",
  "var(--docs-chart-series-5,#b04a7a)",
];
const ACCENT = "var(--docs-chart-accent,#d9572b)";

/** A legend only where color tells series apart: a bar chart with 2 or more series. */
function legendEntries(spec: ChartSpec): LegendEntry[] {
  if (spec.chartType !== "bar" || spec.data.series.length < 2) return [];
  return spec.data.series.map((series, index) => ({
    name: series.name,
    color: spec.focal === series.name ? ACCENT : SERIES_COLORS[index % SERIES_COLORS.length]!,
  }));
}

function plot<M>(h: Html.H<M>, spec: ChartSpec, blockId: string, layout: ChartLayout): DocView<M> {
  return h.div
    .key(layout)
    .attrs({ "data-chart-plot": "", "data-layout": layout })
    .children(svgView(h, renderChartSvg(spec, { layout, idPrefix: `chart-${blockId}-${layout}` })));
}

export type ChartBlockProps = { id: string; spec: ChartSpec };

export const ChartBlock = <M>(h: Html.H<M>, { id, spec }: ChartBlockProps): DocView<M> => {
  const title = spec.title.trim();
  const summary = spec.summary.trim();
  const source = spec.source?.trim();
  const legend = legendEntries(spec);
  const empty = isChartEmpty(spec);
  return h.figure.attrs({ "data-chart": "", "data-chart-type": spec.chartType }).children(
    h.el("style").children(CHART_STYLE),
    title ? h.el("figcaption").attr("data-chart-title", "").children(title) : null,
    summary ? h.p.attr("data-chart-summary", "").children(summary) : null,
    empty
      ? h.div.attr("data-chart-empty", "").children(`This ${spec.chartType} chart has no data yet.`)
      : h.div.children(...(Object.keys(CHART_LAYOUTS) as ChartLayout[]).map((layout) => plot(h, spec, id, layout))),
    !empty && legend.length > 0
      ? h.ul.attr("data-chart-legend", "").children(
          ...legend.map((entry, index) =>
            h.li.key(String(index)).children(
              h.span.attrs({ "data-chart-swatch": "", style: `background:${entry.color}` }),
              entry.name,
            ),
          ),
        )
      : null,
    source ? h.p.attr("data-chart-source", "").children(`Source: ${source}`) : null,
  );
};

/** The invalid-block view, with the first finding so the author knows what to fix. */
export const ChartInvalid = <M>(h: Html.H<M>, finding: { path: string; message: string } | undefined): DocView<M> =>
  h.div.attrs({ "data-chart": "", "data-chart-invalid-block": "" }).children(
    h.el("style").children(CHART_STYLE),
    h.div.attr("data-chart-invalid", "").children(
      `Invalid ${CHART_LABEL} block`,
      finding ? h.span.children(": ", h.code.children(finding.path), ` ${finding.message}`) : null,
    ),
  );
