import { scaleLinear } from "d3-scale";
import type { ChartSpec } from "../state";
import { r, type ChartBody, type RenderContext } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor } from "./tokens";

type QuadrantSpec = Extract<ChartSpec, { chartType: "quadrant" }>;
type QuadrantItem = QuadrantSpec["data"]["items"][number];

const MAX_ITEMS = 12;
const DOT_R = 5;
const TOP = 8;
/** The row under the plot that holds the x axis end labels. */
const X_LABEL_ROW = 18;
const GAP = 8;
/** A label's box around its baseline: 9 units up, 3 down. */
const ASCENT = 9;
const DESCENT = 3;
/** The space between a dot and its label. */
const OFFSET = 4;
/** The page background, for the label halo. */
const PAGE = "var(--docs-page, #fdfdfd)";

type Box = { x0: number; y0: number; x1: number; y1: number };
type Anchor = "start" | "middle" | "end";
/** A placed label: its text, its anchor point and its box. */
type PlacedLabel = { text: string; x: number; y: number; anchor: Anchor; box: Box };

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** The label sides in the order they are tried: right, left, above, below, then the four corners. */
const SIDES = [
  { h: "right", v: "middle" },
  { h: "left", v: "middle" },
  { h: "center", v: "above" },
  { h: "center", v: "below" },
  { h: "right", v: "above" },
  { h: "left", v: "above" },
  { h: "right", v: "below" },
  { h: "left", v: "below" },
] as const;
type Side = (typeof SIDES)[number];

/**
 * The label for a dot at (cx, cy) on one side. A corner label starts just
 * past the dot's center line. A side label slides up or down, and a label
 * above or below slides left or right, to stay in the plot near its edge.
 */
function candidate(text: string, cx: number, cy: number, side: Side, weight: number, plot: Box): PlacedLabel {
  const w = measureChartText(text, CHART_FONT_SIZE.label, weight);
  const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
  const y =
    side.v === "middle"
      ? clamp(cy + (ASCENT - DESCENT) / 2, plot.y0 + ASCENT, plot.y1 - DESCENT)
      : side.v === "above"
        ? cy - DOT_R - OFFSET
        : cy + DOT_R + OFFSET + ASCENT;
  const reach = side.v === "middle" ? DOT_R + OFFSET : 2;
  let x: number;
  let anchor: Anchor;
  let x0: number;
  if (side.h === "right") {
    x = cx + reach;
    anchor = "start";
    x0 = x;
  } else if (side.h === "left") {
    x = cx - reach;
    anchor = "end";
    x0 = x - w;
  } else {
    x = clamp(cx, plot.x0 + w / 2, plot.x1 - w / 2);
    anchor = "middle";
    x0 = x - w / 2;
  }
  return { text, x, y, anchor, box: { x0, x1: x0 + w, y0: y - ASCENT, y1: y + DESCENT } };
}

/**
 * Places each label right, left, above or below its dot, or at one of its
 * corners, at the first side where its box stays in the plot and clears
 * every dot and every placed label. When no side fits, the name gets
 * shorter and the sides are tried again. A name that never fits gets no
 * label; its dot keeps the full name in its title. The focal item always
 * gets a label: as a last resort its label may cover other dots, never
 * another label.
 */
function placeLabels(points: readonly { name: string; cx: number; cy: number; focal: boolean }[], plot: Box): (PlacedLabel | null)[] {
  const dots: Box[] = points.map((p) => ({ x0: p.cx - DOT_R, x1: p.cx + DOT_R, y0: p.cy - DOT_R, y1: p.cy + DOT_R }));
  const placed: Box[] = [];
  const inside = (box: Box) => box.x0 >= plot.x0 && box.x1 <= plot.x1 && box.y0 >= plot.y0 && box.y1 <= plot.y1;
  return points.map((point, index) => {
    const weight = point.focal ? 600 : 400;
    const full = measureChartText(point.name, CHART_FONT_SIZE.label, weight);
    const texts = [point.name];
    for (const share of [0.75, 0.5, 0.33]) {
      const text = truncateChartText(point.name, full * share, CHART_FONT_SIZE.label, weight);
      if (text !== "…" && !texts.includes(text)) texts.push(text);
    }
    const passes = point.focal ? [true, false] : [true];
    for (const avoidDots of passes) {
      for (const text of texts) {
        for (const side of SIDES) {
          const label = candidate(text, point.cx, point.cy, side, weight, plot);
          const clear =
            inside(label.box) &&
            placed.every((box) => !overlaps(box, label.box)) &&
            (!avoidDots || dots.every((dot, other) => other === index || !overlaps(dot, label.box)));
          if (clear) {
            placed.push(label.box);
            return label;
          }
        }
      }
    }
    return null;
  });
}

/**
 * A square plot split at 0.5 on both axes, with one dot per item and its
 * name beside it. The focal item is accent.
 */
export function renderQuadrant(spec: QuadrantSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const narrow = W < 500;
  const items = spec.data.items.slice(0, MAX_ITEMS);
  const [xLow, xHigh] = spec.data.xAxis;
  const [yLow, yHigh] = spec.data.yAxis;

  const maxYLabel = narrow ? 72 : 120;
  const yColumn = Math.ceil(Math.min(maxYLabel, Math.max(measureChartText(yLow), measureChartText(yHigh))));
  const side = Math.floor(Math.min(W - yColumn - GAP - 8 - 4, narrow ? 280 : 400));
  // Center the y labels and the plot together in the width.
  const offset = Math.max(4, Math.floor((W - (yColumn + GAP + side)) / 2));
  const plotLeft = offset + yColumn + GAP;
  const plotTop = TOP;
  const plot: Box = { x0: plotLeft, y0: plotTop, x1: plotLeft + side, y1: plotTop + side };
  const height = plot.y1 + X_LABEL_ROW + 4;

  const x = scaleLinear().domain([0, 1]).range([plot.x0, plot.x1]).clamp(true);
  const y = scaleLinear().domain([0, 1]).range([plot.y1, plot.y0]).clamp(true);

  const children: SvgNode[] = [];
  children.push(
    svg("rect", {
      class: "docs-chart-plot",
      x: plot.x0,
      y: plot.y0,
      width: side,
      height: side,
      fill: "none",
      stroke: chartColor("rule"),
      "stroke-width": 1,
    }),
  );
  children.push(
    svg("g", { class: "docs-chart-thresholds", stroke: chartColor("rule"), "stroke-width": 1.25 }, [
      svg("line", { x1: r(x(0.5)), x2: r(x(0.5)), y1: plot.y0, y2: plot.y1, "data-axis": "x" }),
      svg("line", { x1: plot.x0, x2: plot.x1, y1: r(y(0.5)), y2: r(y(0.5)), "data-axis": "y" }),
    ]),
  );

  // The x end labels share one row, so each gets at most half the plot width.
  const xHalf = side / 2 - 4;
  children.push(
    svg("g", { class: "docs-chart-axis-labels", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label }, [
      svg("text", { x: plot.x0, y: plot.y1 + 15, "text-anchor": "start", "data-axis": "x-low" }, [truncateChartText(xLow, xHalf)]),
      svg("text", { x: plot.x1, y: plot.y1 + 15, "text-anchor": "end", "data-axis": "x-high" }, [truncateChartText(xHigh, xHalf)]),
      svg("text", { x: plot.x0 - GAP, y: plot.y0 + ASCENT, "text-anchor": "end", "data-axis": "y-high" }, [truncateChartText(yHigh, yColumn)]),
      svg("text", { x: plot.x0 - GAP, y: plot.y1 - DESCENT, "text-anchor": "end", "data-axis": "y-low" }, [truncateChartText(yLow, yColumn)]),
    ]),
  );

  const points = items.map((item: QuadrantItem) => ({ item, name: item.name, cx: x(item.x), cy: y(item.y), focal: spec.focal !== undefined && spec.focal === item.id }));
  // The focal item picks its label place first, so it keeps its full name.
  const order = points.map((_, index) => index).sort((a, b) => Number(points[b]!.focal) - Number(points[a]!.focal) || a - b);
  const placedInOrder = placeLabels(order.map((index) => points[index]!), plot);
  const labelFor = new Map(order.map((index, at) => [index, placedInOrder[at]!] as const));

  const marks: SvgNode[] = [];
  const labels: SvgNode[] = [];
  points.forEach((point, index) => {
    const { item, focal } = point;
    marks.push(
      svg(
        "circle",
        {
          class: focal ? "docs-chart-mark docs-chart-mark-focal" : "docs-chart-mark",
          cx: r(point.cx),
          cy: r(point.cy),
          r: DOT_R,
          fill: chartColor(focal ? "accent" : "ink"),
          "data-id": item.id,
          "data-value": `${item.x},${item.y}`,
          "data-focal": focal ? "true" : "false",
        },
        [svg("title", {}, [`${item.name}: ${item.x}, ${item.y}`])],
      ),
    );
    const label = labelFor.get(index);
    if (!label) return;
    labels.push(
      svg(
        "text",
        {
          class: "docs-chart-item-label",
          x: r(label.x),
          y: r(label.y),
          "text-anchor": label.anchor,
          "data-id": item.id,
          fill: chartColor(focal ? "accent" : "muted"),
          "font-weight": focal ? 600 : undefined,
        },
        [label.text],
      ),
    );
  });
  children.push(svg("g", { class: "docs-chart-marks" }, marks));
  // Labels draw over the marks with a halo in the page color (the one paint
  // outside the chart tokens), so a focal label that covers a dot, or a label
  // that crosses a threshold line, stays readable.
  children.push(
    svg(
      "g",
      { class: "docs-chart-labels", "font-size": CHART_FONT_SIZE.label, stroke: PAGE, "stroke-width": 3, "stroke-linejoin": "round", "paint-order": "stroke" },
      labels,
    ),
  );
  return { height, children };
}
