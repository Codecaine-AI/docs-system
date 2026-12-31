import { Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Schema, Stream } from "effect";
import type { ChartSpec } from "@codecaine-ai/docs-model";
import {
  CHART_LAYOUTS,
  CHART_TOKENS,
  chartSeriesToken,
  isChartEmpty,
  renderChartSvg,
  type ChartLayout,
  type ChartToken,
  type SvgNode,
} from "@codecaine-ai/docs-model/chart-render";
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
 *
 * The frame maps each --docs-chart-* token onto a local --chart-* name, with
 * its light fallback from CHART_TOKENS (the one table of chart colors). The
 * SVG itself reads the --docs-chart-* tokens directly (chartColor).
 *
 * A live tree (a browser mount) adds the tooltip, the focusable marks and
 * the legend buttons. Static markup (publish, PDF) has none of them and keeps
 * each mark's native <title>.
 */
const CHART_STYLE = `
[data-chart]{--chart-ink:var(--docs-chart-ink,${CHART_TOKENS.ink});--chart-muted:var(--docs-chart-muted,${CHART_TOKENS.muted});--chart-rule:var(--docs-chart-rule,${CHART_TOKENS.rule});--chart-accent:var(--docs-chart-accent,${CHART_TOKENS.accent});--chart-series-1:var(--docs-chart-series-1,${CHART_TOKENS["series-1"]});--chart-series-2:var(--docs-chart-series-2,${CHART_TOKENS["series-2"]});--chart-series-3:var(--docs-chart-series-3,${CHART_TOKENS["series-3"]});--chart-series-4:var(--docs-chart-series-4,${CHART_TOKENS["series-4"]});--chart-series-5:var(--docs-chart-series-5,${CHART_TOKENS["series-5"]});--chart-text:var(--docs-text,#2a2a2a);container-type:inline-size;margin:var(--ds-space-4,16px) 0;font-family:var(--font-tx02,ui-sans-serif,system-ui,sans-serif);color:var(--chart-text)}
[data-chart-title]{margin:0;font-size:var(--ds-font-size-ui-lg,15px);font-weight:var(--ds-font-weight-semibold,600);line-height:1.4;color:var(--docs-ink,#1f1f1f)}
[data-chart-summary]{margin:var(--ds-space-0-5,2px) 0 var(--ds-space-2,8px);font-size:var(--ds-font-size-ui-md,14px);line-height:var(--ds-line-height-ui,1.45);color:var(--chart-muted)}
[data-chart-plot]{position:relative;display:block;width:100%;max-width:720px}
[data-chart-plot] svg{display:block;width:100%;height:auto;overflow:visible}
[data-chart-plot][data-layout="wide"]{display:none}
@container (min-width: 540px){[data-chart-plot][data-layout="narrow"]{display:none}[data-chart-plot][data-layout="wide"]{display:block}}
[data-chart-plot] [data-chart-hidden]{display:none}
[data-chart-plot] .docs-chart-mark[tabindex]{outline:none}
[data-chart-plot] .docs-chart-mark[tabindex]:focus-visible{outline:var(--ds-border-width-focus,2px) solid var(--chart-accent);outline-offset:1px}
[data-chart-tip]{--chart-tip-dx:-50%;position:absolute;z-index:var(--ds-z-popover,50);transform:translate(var(--chart-tip-dx),calc(-100% - var(--ds-space-2,8px)));width:max-content;max-width:min(32ch,90%);padding:var(--ds-space-1,4px) var(--ds-space-2,8px);border:var(--ds-border-width-hairline,1px) solid var(--chart-rule);border-radius:var(--radius,4px);background:var(--docs-panel,#f8f8f7);box-shadow:var(--ds-shadow-glass,0 4px 12px rgba(0,0,0,.12));font-size:var(--ds-font-size-ui-xs,12px);line-height:var(--ds-line-height-ui,1.45);color:var(--chart-text);pointer-events:none}
[data-chart-tip][data-align="start"]{--chart-tip-dx:calc(-1 * var(--ds-space-3,12px))}
[data-chart-tip][data-align="end"]{--chart-tip-dx:calc(-100% + var(--ds-space-3,12px))}
[data-chart-tip][data-side="below"]{transform:translate(var(--chart-tip-dx),var(--ds-space-3,12px))}
[data-chart-tip-label]{display:block;font-weight:var(--ds-font-weight-semibold,600);color:var(--docs-ink,#1f1f1f)}
[data-chart-tip-value]{display:block;color:var(--chart-muted)}
[data-chart-legend]{display:flex;flex-wrap:wrap;gap:var(--ds-space-1,4px) var(--ds-space-3,12px);margin:var(--ds-space-1-5,6px) 0 0;padding:0;list-style:none;font-size:var(--ds-font-size-ui-sm,13px);color:var(--chart-muted)}
[data-chart-legend] li{display:inline-flex;align-items:center;gap:var(--ds-space-1-5,6px)}
[data-chart-legend] button{display:inline-flex;align-items:center;gap:var(--ds-space-1-5,6px);margin:0;padding:0 var(--ds-space-0-5,2px);border:0;border-radius:var(--radius,4px);background:none;font:inherit;color:inherit;cursor:pointer}
[data-chart-legend] button:focus-visible{outline:var(--ds-border-width-focus,2px) solid var(--chart-accent);outline-offset:1px}
[data-chart-legend] button[aria-pressed="false"]{opacity:.5;text-decoration:line-through}
[data-chart-swatch]{display:inline-block;width:10px;height:10px;border-radius:2px}
[data-chart-source]{margin:var(--ds-space-1-5,6px) 0 0;font-size:var(--ds-font-size-ui-xs,12px);color:var(--chart-muted)}
[data-chart-empty],[data-chart-invalid]{padding:var(--ds-space-3,12px);border:var(--ds-border-width-hairline,1px) dashed var(--chart-rule);border-radius:var(--radius,4px);font-size:var(--ds-font-size-ui-xs,12px);color:var(--chart-muted)}
[data-chart-invalid] code{font-family:var(--docs-font-code,ui-monospace,monospace)}
`;

const ChartSpecData = Schema.declare(
  (value: unknown): value is ChartSpec => typeof value === "object" && value !== null && typeof (value as ChartSpec).chartType === "string",
);

export const ChartBlockProps = Schema.Struct({
  id: Schema.String,
  spec: ChartSpecData,
  /** True only where the host asks for it (the workbench). Without it the chart stays static even in a browser. */
  interactive: Schema.Boolean,
});
export type ChartBlockProps = typeof ChartBlockProps.Type;

/**
 * What the tooltip shows for one mark, read from the mark's own attributes
 * and <title>, so every chart type gets it with no code of its own. `x` and
 * `y` place it, in percent of the plot box.
 */
const ChartTip = Schema.Struct({
  layout: Schema.String,
  label: Schema.String,
  value: Schema.String,
  series: Schema.NullOr(Schema.String),
  x: Schema.Number,
  y: Schema.Number,
});
type ChartTip = typeof ChartTip.Type;

const ChartBlockModel = Schema.Struct({
  /** True in a live tree: the ChartLive Subscription ran. Static markup stays false. */
  live: Schema.Boolean,
  /** The series the reader hid with the legend, by name. */
  hidden: Schema.Array(Schema.String),
  tip: Schema.NullOr(ChartTip),
});

export const ChartBlockMessage = UiSchema.TaggedEnum({
  StartedLive: {},
  EnteredMark: { tip: ChartTip },
  FocusedMark: { tip: ChartTip },
  LeftMark: {},
  BlurredMark: {},
  PressedEscape: {},
  ClickedLegendEntry: { series: Schema.String },
});
type ChartBlockMessage = typeof ChartBlockMessage.Type;

/** What a live tree hands the view: the reader's state and the messages its controls send. */
type Live<M> = {
  hidden: ReadonlySet<string>;
  tip: ChartTip | null;
  enter: (tip: ChartTip) => M;
  focus: (tip: ChartTip) => M;
  leave: M;
  blur: M;
  toggle: (series: string) => M;
};

type SvgContext = { layout: ChartLayout; width: number; height: number };

const classesOf = (node: SvgNode) => String(node.attrs["class"] ?? "").split(" ");

const num = (node: SvgNode, name: string): number | null => {
  const value = Number(node.attrs[name]);
  return Number.isFinite(value) ? value : null;
};

/** Where a mark's tooltip points, in viewBox units: the top of its shape. */
function anchorOf(node: SvgNode): { x: number; y: number } | null {
  const x = num(node, "x");
  const y = num(node, "y");
  const width = num(node, "width");
  if (x !== null && y !== null && width !== null) return { x: x + width / 2, y };
  const cx = num(node, "cx");
  const cy = num(node, "cy");
  if (cx !== null && cy !== null) return { x: cx, y: cy - (num(node, "r") ?? num(node, "ry") ?? 0) };
  const translate = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/.exec(String(node.attrs["transform"] ?? ""));
  if (translate) return { x: Number(translate[1]), y: Number(translate[2]) };
  return null;
}

const titleOf = (node: SvgNode): string | null => {
  const title = node.children.find((child): child is SvgNode => typeof child !== "string" && child.tag === "title");
  const text = title?.children.filter((child): child is string => typeof child === "string").join("");
  return text ? text : null;
};

/**
 * The tooltip of a mark. The <title> reads "label: value" for every chart
 * type, so the text after its last ": " is the formatted value. A mark with
 * no title falls back to its data-id and raw data-value.
 */
function tipOf(node: SvgNode, ctx: SvgContext): ChartTip {
  const id = String(node.attrs["data-id"] ?? "");
  const raw = node.attrs["data-value"];
  const series = node.attrs["data-series"];
  const title = titleOf(node);
  const split = title?.lastIndexOf(": ") ?? -1;
  const anchor = anchorOf(node) ?? { x: ctx.width / 2, y: 0 };
  return {
    layout: ctx.layout,
    label: title && split > 0 ? title.slice(0, split) : id || (title ?? ""),
    value: title && split > 0 ? title.slice(split + 2) : raw === undefined ? "" : String(raw),
    series: series === undefined ? null : String(series),
    x: ctx.width > 0 ? (anchor.x / ctx.width) * 100 : 50,
    y: ctx.height > 0 ? (anchor.y / ctx.height) * 100 : 0,
  };
}

/**
 * Maps the renderer's pure SVG tree onto Effect UI elements: the root through
 * `h.svg`, which opens the SVG namespace, and every child through `h.el`, as
 * the icon helper does (effect-ui/icon.ts). In a live tree a hidden series'
 * elements get data-chart-hidden, and every other mark is focusable and
 * reports hover and focus.
 */
function svgChildren<M>(h: Html.H<M>, node: SvgNode, ctx: SvgContext, live: Live<M> | null): Array<DocView<M>> {
  return node.children.map((child, index) => {
    if (typeof child === "string") return child;
    let builder = h.el(child.tag).key(String(index));
    for (const [name, value] of Object.entries(child.attrs)) builder = builder.attr(name, String(value));
    if (live) {
      const series = child.attrs["data-series"];
      if (series !== undefined && live.hidden.has(String(series))) {
        builder = builder.attr("data-chart-hidden", "");
      } else if (classesOf(child).includes("docs-chart-mark")) {
        const tip = tipOf(child, ctx);
        builder = builder
          .attr("tabindex", "0")
          .on("pointerenter", live.enter(tip))
          .on("pointerleave", live.leave)
          .on("focus", live.focus(tip))
          .on("blur", live.blur);
      }
    }
    return builder.children(...svgChildren(h, child, ctx, live));
  });
}

function svgView<M>(h: Html.H<M>, root: SvgNode, layout: ChartLayout, live: Live<M> | null): DocView<M> {
  const attrs = Object.fromEntries(Object.entries(root.attrs).map(([name, value]) => [name, String(value)]));
  const [, , width = 0, height = 0] = String(root.attrs["viewBox"] ?? "").split(/\s+/).map(Number);
  return h.svg.attrs(attrs as never).children(...svgChildren(h, root, { layout, width, height }, live));
}

function tipView<M>(h: Html.H<M>, tip: ChartTip): DocView<M> {
  return h.div
    .key("tip")
    .attrs({
      "data-chart-tip": "",
      "data-series": tip.series ?? undefined,
      "data-align": tip.x < 20 ? "start" : tip.x > 80 ? "end" : "center",
      "data-side": tip.y < 25 ? "below" : "above",
      "aria-hidden": "true",
    })
    .style({ left: `${tip.x}%`, top: `${tip.y}%` })
    .children(
      h.span.attr("data-chart-tip-label", "").children(tip.label),
      tip.value ? h.span.attr("data-chart-tip-value", "").children(tip.value) : null,
    );
}

type LegendEntry = { name: string; token: ChartToken };

/** A legend only where color tells series apart: a bar or line chart with 2 or more series. */
function legendEntries(spec: ChartSpec): LegendEntry[] {
  if ((spec.chartType !== "bar" && spec.chartType !== "line") || spec.data.series.length < 2) return [];
  return spec.data.series.map((series, index) => ({
    name: series.name,
    token: spec.focal === series.name ? "accent" : chartSeriesToken(index),
  }));
}

function legendView<M>(h: Html.H<M>, legend: LegendEntry[], live: Live<M> | null): DocView<M> {
  return h.ul.attr("data-chart-legend", "").children(
    ...legend.map((entry, index) => {
      const swatch = h.span.attrs({ "data-chart-swatch": "", style: `background:var(--chart-${entry.token})` });
      if (!live) return h.li.key(String(index)).children(swatch, entry.name);
      const shown = !live.hidden.has(entry.name);
      return h.li.key(String(index)).children(
        h.button
          .attrs({ type: "button", "aria-pressed": shown ? "true" : "false", "data-chart-legend-entry": "", "data-series": entry.name })
          .on("click", live.toggle(entry.name))
          .children(swatch, entry.name),
      );
    }),
  );
}

function plot<M>(h: Html.H<M>, spec: ChartSpec, blockId: string, layout: ChartLayout, live: Live<M> | null): DocView<M> {
  const tip = live?.tip?.layout === layout ? live.tip : null;
  return h.div
    .key(layout)
    .attrs({ "data-chart-plot": "", "data-visual-surface": "", "data-layout": layout })
    .children(
      svgView(h, renderChartSvg(spec, { layout}), layout, live),
      tip ? tipView(h, tip) : null,
    );
}

/** The chart figure. With `live` null it is the static markup: no tooltip, no tabindex, no handlers. */
function chartFigure<M>(h: Html.H<M>, { id, spec }: ChartBlockProps, live: Live<M> | null) {
  const title = spec.title.trim();
  const summary = spec.summary.trim();
  const source = spec.source?.trim();
  const legend = legendEntries(spec);
  const empty = isChartEmpty(spec);
  return h.figure.attrs({ "data-chart": "", "data-chart-type": spec.chartType, "data-chart-live": live ? "" : undefined }).children(
    h.el("style").children(CHART_STYLE),
    title ? h.el("figcaption").attr("data-chart-title", "").children(title) : null,
    summary ? h.p.attr("data-chart-summary", "").children(summary) : null,
    empty
      ? h.div.attr("data-chart-empty", "").children(`This ${spec.chartType} chart has no data yet.`)
      : h.div.children(...(Object.keys(CHART_LAYOUTS) as ChartLayout[]).map((layout) => plot(h, spec, id, layout, live))),
    !empty && legend.length > 0 ? legendView(h, legend, live) : null,
    source ? h.p.attr("data-chart-source", "").children(`Source: ${source}`) : null,
  );
}

/** The series names a legend toggles: every series of a bar or line chart. */
const seriesNames = (spec: ChartSpec): string[] =>
  spec.chartType === "bar" || spec.chartType === "line" ? spec.data.series.map((series) => series.name) : [];

/**
 * The hidden series that still apply. A spec edit can drop a series the reader
 * hid, or drop every series the reader left visible: a name the chart no
 * longer has is ignored, and when nothing would stay visible nothing hides,
 * so an edit never leaves a blank chart with no legend to undo it.
 */
function visibleHidden(spec: ChartSpec, hidden: ReadonlyArray<string>): ReadonlySet<string> {
  const names = seriesNames(spec);
  const kept = hidden.filter((name) => names.includes(name));
  return kept.length >= names.length ? new Set() : new Set(kept);
}

/** Hides or shows one series. The last visible series stays: a click on it does nothing. */
function toggledHidden(spec: ChartSpec, hidden: ReadonlyArray<string>, series: string): ReadonlyArray<string> | null {
  const names = seriesNames(spec);
  const kept = [...visibleHidden(spec, hidden)];
  if (kept.includes(series)) return kept.filter((name) => name !== series);
  if (!names.includes(series)) return null;
  const visible = names.filter((name) => !kept.includes(name));
  return visible.length <= 1 ? null : [...kept, series];
}

/** Starts the live tree once, in a browser. A Subscription never runs on the server, so static markup stays static. */
const chartLive = Subscription.make("ChartLive", Stream.make(ChartBlockMessage.StartedLive()));

/**
 * The chart block. Its state is the reader's: which series the legend hid
 * and which mark's tooltip shows. Static markup (publish, PDF) is the same
 * figure with no tooltip, no focusable marks and a plain legend list.
 */
export const ChartBlock = Html.component({
  name: "ChartBlock",
  props: ChartBlockProps,
  model: ChartBlockModel,
  message: ChartBlockMessage,
}).make({
  init: () => ({ live: false, hidden: [], tip: null }),
  update: {
    StartedLive: ($) => ($.model.live ? $.model : $.evolve({ live: true })),
    EnteredMark: ($, { tip }) => $.evolve({ tip }),
    FocusedMark: ($, { tip }) => $.evolve({ tip }),
    LeftMark: ($) => ($.model.tip === null ? $.model : $.evolve({ tip: null })),
    BlurredMark: ($) => ($.model.tip === null ? $.model : $.evolve({ tip: null })),
    PressedEscape: ($) => ($.model.tip === null ? $.model : $.evolve({ tip: null })),
    ClickedLegendEntry: ($, { series }) => {
      const hidden = toggledHidden($.props.spec, $.model.hidden, series);
      if (hidden === null) return $.model;
      const tip = $.model.tip !== null && $.model.tip.series !== null && hidden.includes($.model.tip.series) ? null : $.model.tip;
      return $.evolve({ hidden, tip });
    },
  },
  subscriptions: ({ model, props }) => [
    !model.live && props.interactive && chartLive,
    model.tip !== null &&
      HtmlSubscription.onDocument("keydown", ({ key }) => (key === "Escape" ? ChartBlockMessage.PressedEscape() : undefined)),
  ],
  view: (h, model) => {
    const live: Live<ChartBlockMessage> | null = model.live
      ? {
          hidden: visibleHidden(h.props.spec, model.hidden),
          tip: model.tip,
          enter: (tip) => ChartBlockMessage.EnteredMark({ tip }),
          focus: (tip) => ChartBlockMessage.FocusedMark({ tip }),
          leave: ChartBlockMessage.LeftMark(),
          blur: ChartBlockMessage.BlurredMark(),
          toggle: (series) => ChartBlockMessage.ClickedLegendEntry({ series }),
        }
      : null;
    return chartFigure(h, h.props, live);
  },
});

/** The invalid-block view, with the first finding so the author knows what to fix. */
export const ChartInvalid = <M>(h: Html.H<M>, finding: { path: string; message: string } | undefined): DocView<M> =>
  h.div.attrs({ "data-chart": "", "data-chart-invalid-block": "" }).children(
    h.el("style").children(CHART_STYLE),
    h.div.attr("data-chart-invalid", "").children(
      `Invalid ${CHART_LABEL} block`,
      finding ? h.span.children(": ", h.code.children(finding.path), ` ${finding.message}`) : null,
    ),
  );
