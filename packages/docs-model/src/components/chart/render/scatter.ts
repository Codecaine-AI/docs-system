import { scaleLinear, type ScaleLinear } from "d3-scale";
import type { ChartAxis, ChartSpec } from "../state";
import { formatTicks, formatValue, r, type ChartBody, type RenderContext } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor } from "./tokens";

type ScatterSpec = Extract<ChartSpec, { chartType: "scatter" }>;

const TICK_COUNT = 5;
const AXIS_LABEL_ROW = 16;
const TICK_GAP = 8;
/** A point label's box height, and the space kept between a label and its point or another label. */
const LABEL_HEIGHT = 12;
const LABEL_OFFSET = 7;
const LABEL_GAP = 2;

/**
 * One linear axis: from `axis.min` when set (or lower, when the data goes
 * below it), else from the nice data range. A scatter need not include 0.
 */
function axisScale(values: readonly number[], axis: ChartAxis | undefined): { scale: ScaleLinear<number, number>; floor: number | undefined } {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const floor = axis?.min !== undefined ? Math.min(axis.min, lo) : undefined;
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

/** The tick values: the scale's nice ticks, with the floor first when the spec sets one. */
function tickValues(scale: ScaleLinear<number, number>, floor: number | undefined, count: number, minSpacing: number): number[] {
  const ticks = scale.ticks(count);
  if (floor === undefined || ticks[0] === floor) return ticks;
  return [floor, ...ticks.filter((value) => Math.abs(scale(value) - scale(floor)) > minSpacing)];
}

type Box = { x0: number; y0: number; x1: number; y1: number };

const overlaps = (a: Box, b: Box, gap: number) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;

/** A placed point label: its box, and whether it sits away from its point (then it gets a leader line). */
export type ScatterLabel = Box & { id: string; text: string; leader: boolean };

/** The eight sides tried around a point, in order of preference. */
const SIDES = [
  [1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [1, 1], [-1, -1], [-1, 1],
] as const;

/**
 * Places each label beside its point: right, left, above, below, then the
 * four corners, first close to the point and then further out. A spot must
 * stay inside the plot and clear every placed label. Among those, the spot
 * covering the fewest points wins, then the nearest one. A label with no
 * free spot is left out; its point's tooltip still names it.
 */
function placeLabels(
  items: readonly { id: string; x: number; y: number; radius: number; text: string; weight: number }[],
  dots: readonly { x: number; y: number; radius: number }[],
  plot: Box,
): ScatterLabel[] {
  const placed: ScatterLabel[] = [];
  const dotBoxes = dots.map((dot) => ({ x0: dot.x - dot.radius, y0: dot.y - dot.radius, x1: dot.x + dot.radius, y1: dot.y + dot.radius }));
  for (const item of items) {
    const w = measureChartText(item.text, CHART_FONT_SIZE.label, item.weight);
    const h = LABEL_HEIGHT;
    let best: { box: Box; cost: number; leader: boolean } | undefined;
    [0, 12, 26, 44].forEach((extra, ring) => {
      const off = item.radius + LABEL_OFFSET - 3 + extra;
      SIDES.forEach(([dx, dy], order) => {
        const x0 = dx > 0 ? item.x + off : dx < 0 ? item.x - off - w : item.x - w / 2;
        const y0 = dy > 0 ? item.y + off : dy < 0 ? item.y - off - h : item.y - h / 2;
        const box = { x0, y0, x1: x0 + w, y1: y0 + h };
        if (box.x0 < plot.x0 || box.x1 > plot.x1 || box.y0 < plot.y0 || box.y1 > plot.y1) return;
        if (placed.some((other) => overlaps(box, other, LABEL_GAP))) return;
        const covered = dotBoxes.filter((dot) => overlaps(box, dot, 0)).length;
        const cost = covered * 1000 + ring * 10 + order;
        if (!best || cost < best.cost) best = { box, cost, leader: ring > 0 };
      });
    });
    if (best) placed.push({ ...best.box, id: item.id, text: item.text, leader: best.leader });
  }
  return placed;
}

/** The point on the box edge nearest to (x, y). */
function nearestOnBox(box: Box, x: number, y: number): { x: number; y: number } {
  return { x: Math.min(box.x1, Math.max(box.x0, x)), y: Math.min(box.y1, Math.max(box.y0, y)) };
}

type Tick = { at: number; center: number; text: string; half: number };

/** x ticks whose labels fit side by side: fewer ticks until no two labels touch. */
function xTicks(scale: ScaleLinear<number, number>, floor: number | undefined, width: number): Tick[] {
  for (let count = width < 500 ? 5 : 9; count >= 1; count--) {
    const values = tickValues(scale, floor, count, 24);
    const labels = formatTicks(values);
    const ticks = values.map((value, index) => {
      const label = labels[index]!;
      const half = measureChartText(label, CHART_FONT_SIZE.tick) / 2;
      const at = scale(value);
      return { at, center: Math.min(width - 2 - half, Math.max(2 + half, at)), text: label, half };
    });
    const fits = ticks.every((one, index) => index === 0 || ticks[index - 1]!.center + ticks[index - 1]!.half + TICK_GAP <= one.center - one.half);
    if (fits) return ticks;
  }
  return [];
}

function text(attrs: Record<string, string | number | undefined>, content: string): SvgNode {
  return svg("text", attrs, [content]);
}

export function renderScatter(spec: ScatterSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const narrow = W < 500;
  const points = spec.data.points;

  const { scale: y, floor: yFloor } = axisScale(points.map((point) => point.y), spec.y);
  const { scale: x, floor: xFloor } = axisScale(points.map((point) => point.x), spec.x);

  const plotH = narrow ? 220 : 300;
  const top = 8 + (spec.y?.label ? AXIS_LABEL_ROW : 0) + 6;
  const plotBottom = top + plotH;
  y.range([plotBottom, top]);
  const yTicks = tickValues(y, yFloor, TICK_COUNT, 12);
  const yLabels = formatTicks(yTicks);
  const tickWidth = Math.max(...yLabels.map((label) => measureChartText(label, CHART_FONT_SIZE.tick)));
  const left = Math.max(24, Math.ceil(tickWidth) + 10);
  const right = W - 12;
  x.range([left, right]);
  const ticksX = xTicks(x, xFloor, W);
  const height = plotBottom + 20 + (spec.x?.label ? AXIS_LABEL_ROW : 0) + 4;

  const children: SvgNode[] = [];
  children.push(
    svg("g", { class: "docs-chart-grid", stroke: chartColor("rule"), "stroke-width": 1 }, [
      ...yTicks.map((value) => svg("line", { x1: left, x2: right, y1: r(y(value)), y2: r(y(value)) })),
      ...ticksX.map((one) => svg("line", { x1: r(one.at), x2: r(one.at), y1: top, y2: plotBottom })),
    ]),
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
      ticksX.map((one) => text({ x: r(one.center), y: plotBottom + 15 }, one.text)),
    ),
  );
  if (spec.y?.label) {
    children.push(text({ class: "docs-chart-axis-label", x: 0, y: 8 + 9, fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label }, spec.y.label));
  }
  if (spec.x?.label) {
    children.push(
      text(
        { class: "docs-chart-axis-label", x: r((left + right) / 2), y: plotBottom + 20 + 13, "text-anchor": "middle", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label },
        spec.x.label,
      ),
    );
  }

  const drawn = points.map((point) => {
    const focal = spec.focal !== undefined && spec.focal === point.id;
    return { point, focal, cx: x(point.x), cy: y(point.y), radius: focal ? 5 : 4 };
  });
  // The focal point draws last, so it sits on top.
  const ordered = [...drawn].sort((a, b) => Number(a.focal) - Number(b.focal));
  children.push(
    svg(
      "g",
      { class: "docs-chart-marks" },
      ordered.map(({ point, focal, cx, cy, radius }) =>
        svg(
          "circle",
          {
            class: focal ? "docs-chart-mark docs-chart-mark-focal" : "docs-chart-mark",
            cx: r(cx),
            cy: r(cy),
            r: radius,
            fill: chartColor(focal ? "accent" : "ink"),
            "fill-opacity": focal ? 1 : 0.75,
            "data-id": point.id,
            "data-value": `${point.x},${point.y}`,
            "data-focal": focal ? "true" : "false",
          },
          [svg("title", {}, [`${point.label ?? point.id}: ${formatValue(point.x, spec.x)}, ${formatValue(point.y, spec.y)}`])],
        ),
      ),
    ),
  );

  // The focal point's label is placed first, so it gets the best spot.
  const labeled = drawn
    .filter((item) => item.point.label)
    .sort((a, b) => Number(b.focal) - Number(a.focal))
    .map((item) => ({ id: item.point.id, x: item.cx, y: item.cy, radius: item.radius, weight: item.focal ? 600 : 400, text: truncateChartText(item.point.label!, narrow ? 120 : 200, CHART_FONT_SIZE.label, item.focal ? 600 : 400) }));
  const labels = placeLabels(labeled, drawn.map((item) => ({ x: item.cx, y: item.cy, radius: item.radius })), { x0: left, y0: top, x1: right, y1: plotBottom });
  const leaders = labels.flatMap((label) => {
    if (!label.leader) return [];
    const point = drawn.find((item) => item.point.id === label.id)!;
    const end = nearestOnBox(label, point.cx, point.cy);
    const length = Math.hypot(end.x - point.cx, end.y - point.cy);
    const start = { x: point.cx + ((end.x - point.cx) / length) * (point.radius + 1), y: point.cy + ((end.y - point.cy) / length) * (point.radius + 1) };
    return [svg("line", { x1: r(start.x), y1: r(start.y), x2: r(end.x), y2: r(end.y), "data-id": label.id })];
  });
  if (leaders.length > 0) {
    children.push(svg("g", { class: "docs-chart-leaders", stroke: chartColor("muted"), "stroke-opacity": 0.6, "stroke-width": 0.75 }, leaders));
  }
  if (labels.length > 0) {
    children.push(
      svg(
        "g",
        { class: "docs-chart-point-labels", "font-size": CHART_FONT_SIZE.label },
        labels.map((label) => {
          const focal = spec.focal === label.id;
          return text(
            {
              class: "docs-chart-point-label",
              x: r(label.x0),
              y: r((label.y0 + label.y1) / 2),
              dy: "0.32em",
              fill: chartColor(focal ? "accent" : "muted"),
              "font-weight": focal ? 600 : undefined,
              "data-id": label.id,
            },
            label.text,
          );
        }),
      ),
    );
  }
  return { height, children };
}
