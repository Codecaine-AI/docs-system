import { scaleLinear } from "d3-scale";
import type { ChartSpec } from "../state";
import { formatValue, r, type ChartBody, type RenderContext } from "./shared";
import { svg, type SvgNode } from "./svg-node";
import { CHART_FONT_SIZE, measureChartText, truncateChartText } from "./text";
import { chartColor } from "./tokens";

type HeatmapSpec = Extract<ChartSpec, { chartType: "heatmap" }>;

const TOP = 8;
const COL_LABEL_ROW = 16;
const CELL_GAP = 2;
/** The lightest and darkest cell opacity. A zero cell stays visible, so it reads apart from a null cell. */
const MIN_OPACITY = 0.08;
const MAX_OPACITY = 1;
/**
 * The halo behind a cell's value text. This is the one paint outside the
 * chart tokens: the page background token. Muted text on a page-colored halo
 * reads at 7.45:1 in light and 8.23:1 in dark, whatever the cell's shade, so
 * no cell value falls below 4.5:1.
 */
const HALO = "var(--docs-page, #fdfdfd)";

/**
 * A grid of cells on a sequential single-hue scale from 0 to the largest
 * value: ink with an opacity that grows with the value. The focal row uses
 * accent on the same scale. A null cell is an empty cell with a dashed edge.
 */
export function renderHeatmap(spec: HeatmapSpec, ctx: RenderContext): ChartBody {
  const W = ctx.width;
  const narrow = W < 500;
  const rows = spec.data.rows;
  const cols = spec.data.cols;
  const cell = (row: number, col: number): number | null => {
    const value = spec.data.values[row]?.[col];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };

  const values = rows.flatMap((_, row) => cols.map((_, col) => cell(row, col))).filter((value): value is number => value !== null);
  const max = Math.max(0, ...values);
  const opacity = scaleLinear()
    .domain([0, max > 0 ? max : 1])
    .range([MIN_OPACITY, MAX_OPACITY])
    .clamp(true);

  const isFocal = (row: string) => spec.focal !== undefined && spec.focal === row;
  const maxLabel = narrow ? 96 : 160;
  const labelColumn = Math.min(maxLabel, Math.max(...rows.map((row) => measureChartText(row, CHART_FONT_SIZE.label, isFocal(row) ? 600 : 400))));
  const labelEnd = Math.ceil(labelColumn) + 2;
  const left = labelEnd + 8;
  const right = 4;
  // Keep a cell at most 88 units wide, so a wide layout with few columns does not draw slabs.
  const step = Math.min(88, (W - left - right) / cols.length);
  const cellW = step - CELL_GAP;
  const cellH = narrow ? 28 : 32;
  const top = TOP + COL_LABEL_ROW;
  const height = top + rows.length * cellH + 4;

  const children: SvgNode[] = [];
  children.push(
    svg(
      "g",
      { class: "docs-chart-categories docs-chart-col-labels", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label, "text-anchor": "middle" },
      cols.map((col, index) => svg("text", { x: r(left + index * step + cellW / 2), y: top - 6 }, [truncateChartText(col, cellW - 2)])),
    ),
  );
  children.push(
    svg(
      "g",
      { class: "docs-chart-categories docs-chart-row-labels", fill: chartColor("muted"), "font-size": CHART_FONT_SIZE.label, "text-anchor": "end" },
      rows.map((row, index) => {
        const weight = isFocal(row) ? 600 : 400;
        return svg(
          "text",
          { x: labelEnd, y: r(top + index * cellH + (cellH - CELL_GAP) / 2), dy: "0.32em", "font-weight": isFocal(row) ? 600 : undefined, "data-id": row },
          [truncateChartText(row, labelColumn, CHART_FONT_SIZE.label, weight)],
        );
      }),
    ),
  );

  const cells: SvgNode[] = [];
  const texts: SvgNode[] = [];
  rows.forEach((row, rowIndex) => {
    const focal = isFocal(row);
    cols.forEach((col, colIndex) => {
      const value = cell(rowIndex, colIndex);
      const x = left + colIndex * step;
      const y = top + rowIndex * cellH;
      const h = cellH - CELL_GAP;
      const shown = value === null ? "no data" : formatValue(value);
      const common = {
        class: focal ? "docs-chart-mark docs-chart-mark-focal" : "docs-chart-mark",
        x: r(x),
        y: r(y),
        width: r(cellW),
        height: r(h),
        rx: 2,
        "data-id": `${row}:${col}`,
        "data-value": value === null ? "null" : value,
        "data-focal": focal ? "true" : "false",
      };
      const title = svg("title", {}, [`${row}, ${col}: ${shown}`]);
      if (value === null) {
        cells.push(svg("rect", { ...common, fill: "none", "pointer-events": "all", stroke: chartColor("rule"), "stroke-width": 1, "stroke-dasharray": "3 2" }, [title]));
        return;
      }
      const alpha = opacity(value);
      cells.push(svg("rect", { ...common, fill: chartColor(focal ? "accent" : "ink"), "fill-opacity": r(alpha) }, [title]));
      const label = formatValue(value);
      if (measureChartText(label) <= cellW - 6) {
        texts.push(
          svg(
            "text",
            {
              x: r(x + cellW / 2),
              y: r(y + h / 2),
              dy: "0.32em",
              fill: chartColor("muted"),
              stroke: HALO,
              "stroke-width": 3,
              "stroke-linejoin": "round",
              "paint-order": "stroke",
              "data-id": `${row}:${col}`,
            },
            [label],
          ),
        );
      }
    });
  });
  children.push(svg("g", { class: "docs-chart-marks" }, cells));
  children.push(
    svg("g", { class: "docs-chart-value-labels", "font-size": CHART_FONT_SIZE.label, "text-anchor": "middle", "pointer-events": "none" }, texts),
  );
  return { height, children };
}
