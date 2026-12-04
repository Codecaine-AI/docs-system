import { scaleUtc } from "d3-scale";
import { symbol, symbolDiamond2 } from "d3-shape";
import { parseChartDate, type ChartSpec } from "../state";
import { r, type ChartBody, type RenderContext } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor } from "./tokens";

type TimelineSpec = Extract<ChartSpec, { chartType: "timeline" }>;
type TimelineEvent = TimelineSpec["data"]["events"][number];

const DAY = 86_400_000;
const PAD_X = 16;
/** Space kept between two labels in one lane, and between a label and a stem. */
const LABEL_GAP = 8;
const STEM_GAP = 3;
const LANE_HEIGHT = 16;
const TOP = 8;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A placed label: its lane and its box on x. The text is centered in the box. */
export type TimelineLabel = { lane: number; x0: number; x1: number; text: string };

/**
 * A tick's label follows the tick's own alignment, not the span: a year tick
 * (Jan 1) shows the year, a month tick shows the month, a day tick shows the
 * day, and a tick inside a day shows its time. d3's UTC ticks always land on
 * one of these boundaries, so two ticks never share a label within a year.
 * A month tick names its year on the first tick, so a reader can place it.
 */
export function chartDateTickLabel(date: Date, spanDays: number, first: boolean): string {
  const month = MONTHS[date.getUTCMonth()]!;
  const year = date.getUTCFullYear();
  const day = date.getUTCDate();
  const midnight =
    date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  if (midnight && day === 1 && date.getUTCMonth() === 0 && spanDays > 120) return String(year);
  if (midnight && day === 1 && spanDays > 120) return first ? `${month} ${year}` : month;
  if (midnight) return `${month} ${day}`;
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = date.getUTCSeconds();
  const ms = date.getUTCMilliseconds();
  // Seconds show when a tick has them, and milliseconds when a tick has them, so sub-second ticks stay distinct.
  const seconds = ss || ms ? `:${String(ss).padStart(2, "0")}${ms ? `.${String(ms).padStart(3, "0").replace(/0+$/, "")}` : ""}` : "";
  return `${month} ${day} ${hh}:${mm}${seconds}`;
}

/**
 * Puts each label in the first lane where it fits. A label fits a lane when
 * its box clears every earlier box in that lane, its stem clears every box in
 * a lower lane, and its box clears the stem of every label in a higher lane.
 * When no lane meets the stem rules, the first lane clear of other boxes wins,
 * so a label never overlaps another label.
 */
function placeLabels(items: readonly { x: number; text: string }[], width: number): TimelineLabel[] {
  const placed: (TimelineLabel & { stem: number })[] = [];
  const result: TimelineLabel[] = [];
  for (const item of items) {
    const textWidth = measureChartText(item.text);
    const half = textWidth / 2;
    const center = Math.min(width - 2 - half, Math.max(2 + half, item.x));
    const box = { x0: center - half, x1: center + half };
    const boxClear = (lane: number) =>
      placed.every((other) => other.lane !== lane || box.x1 + LABEL_GAP <= other.x0 || other.x1 + LABEL_GAP <= box.x0);
    const stemsClear = (lane: number) =>
      placed.every((other) => {
        if (other.lane < lane) return item.x < other.x0 - STEM_GAP || item.x > other.x1 + STEM_GAP;
        if (other.lane > lane) return other.stem < box.x0 - STEM_GAP || other.stem > box.x1 + STEM_GAP;
        return true;
      });
    const maxLane = placed.reduce((max, other) => Math.max(max, other.lane + 1), 0);
    let lane = -1;
    for (let candidate = 0; candidate <= maxLane; candidate++) {
      if (boxClear(candidate) && stemsClear(candidate)) {
        lane = candidate;
        break;
      }
    }
    if (lane < 0) {
      lane = 0;
      while (!boxClear(lane)) lane++;
    }
    const label = { lane, ...box, text: item.text };
    placed.push({ ...label, stem: item.x });
    result.push(label);
  }
  return result;
}

export function renderTimeline(spec: TimelineSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const events = spec.data.events
    .map((event, index) => ({ event, index, time: parseChartDate(event.date) }))
    .filter((item) => Number.isFinite(item.time))
    .sort((a, b) => a.time - b.time || a.index - b.index);

  const times = events.map((item) => item.time);
  let lo = Math.min(...times);
  let hi = Math.max(...times);
  if (lo === hi) {
    lo -= DAY;
    hi += DAY;
  }
  const x = scaleUtc().domain([new Date(lo), new Date(hi)]).range([PAD_X, W - PAD_X]);
  const spanDays = (hi - lo) / DAY;

  const labels = placeLabels(
    events.map((item) => ({ x: x(new Date(item.time)), text: truncateChartText(item.event.label, W - 8) })),
    W,
  );
  const laneCount = Math.max(1, ...labels.map((label) => label.lane + 1));
  const axisY = TOP + 10 + LANE_HEIGHT * laneCount + 6;
  const height = axisY + 6 + 16 + 6;
  const baseline = (lane: number) => axisY - LANE_HEIGHT - 6 - lane * LANE_HEIGHT;

  const ticks = timeTicks(x, spanDays, W);
  const children: SvgNode[] = [];
  children.push(
    svg("g", { class: "docs-chart-axis", stroke: chartColor("rule") }, [
      svg("line", { x1: PAD_X, x2: W - PAD_X, y1: axisY, y2: axisY, "stroke-width": 1.25 }),
      ...ticks.map((tick) => svg("line", { x1: r(tick.x), x2: r(tick.x), y1: axisY, y2: axisY + 4, "stroke-width": 1 })),
    ]),
  );
  children.push(
    svg(
      "g",
      { class: "docs-chart-ticks", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.tick, "text-anchor": "middle" },
      ticks.map((tick) => svg("text", { x: r(tick.center), y: axisY + 17 }, [tick.text])),
    ),
  );

  const stems: SvgNode[] = [];
  const marks: SvgNode[] = [];
  const texts: SvgNode[] = [];
  const diamond = symbol(symbolDiamond2, 70)() ?? "";
  events.forEach((item, order) => {
    const label = labels[order]!;
    const event: TimelineEvent = item.event;
    const focal = spec.focal !== undefined && spec.focal === event.id;
    const cx = x(new Date(item.time));
    const base = baseline(label.lane);
    stems.push(svg("line", { x1: r(cx), x2: r(cx), y1: axisY - 7, y2: base + 4, "data-id": event.id }));
    const common = {
      class: focal ? "docs-chart-mark docs-chart-mark-focal" : "docs-chart-mark",
      fill: chartColor(focal ? "accent" : "ink"),
      "data-id": event.id,
      "data-value": event.date,
      "data-focal": focal ? "true" : "false",
      "data-milestone": event.milestone ? "true" : undefined,
    };
    const title = svg("title", {}, [`${event.label}: ${event.date}`]);
    marks.push(
      event.milestone
        ? svg("path", { ...common, d: diamond, transform: `translate(${r(cx)},${axisY})` }, [title])
        : svg("circle", { ...common, cx: r(cx), cy: axisY, r: 4.5 }, [title]),
    );
    texts.push(
      svg(
        "text",
        {
          class: "docs-chart-event-label",
          x: r((label.x0 + label.x1) / 2),
          y: base,
          "data-id": event.id,
          "data-lane": label.lane,
          fill: chartColor(focal ? "accent" : "muted"),
          "font-weight": focal ? 600 : undefined,
        },
        [label.text],
      ),
    );
  });
  children.push(svg("g", { class: "docs-chart-stems", stroke: chartColor("ink"), "stroke-opacity": 0.45, "stroke-width": 1 }, stems));
  children.push(svg("g", { class: "docs-chart-labels", "font-size": CHART_FONT_SIZE.label, "text-anchor": "middle" }, texts));
  children.push(svg("g", { class: "docs-chart-marks" }, marks));
  return { height, children };
}

type Tick = { x: number; center: number; text: string };

/** Date ticks whose labels fit side by side: fewer ticks until no two labels touch. */
function timeTicks(x: ReturnType<typeof scaleUtc<number>>, spanDays: number, width: number): Tick[] {
  for (let count = width < 500 ? 4 : 8; count >= 1; count--) {
    const ticks = x.ticks(count).map((date, index) => {
      const text = chartDateTickLabel(date, spanDays, index === 0);
      const half = measureChartText(text, CHART_FONT_SIZE.tick) / 2;
      const px = x(date);
      return { x: px, center: Math.min(width - 2 - half, Math.max(2 + half, px)), text, half };
    });
    const fits = ticks.every((tick, index) => index === 0 || ticks[index - 1]!.center + ticks[index - 1]!.half + 8 <= tick.center - tick.half);
    if (fits) return ticks;
  }
  return [];
}
