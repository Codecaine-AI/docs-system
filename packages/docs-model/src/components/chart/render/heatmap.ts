import type { ChartSpec } from "../state";
import type { ChartBody, RenderContext } from "./shared";

type HeatmapSpec = Extract<ChartSpec, { chartType: "heatmap" }>;

/** Draws a heatmap chart. Not built yet: returns no marks. */
export function renderHeatmap(_spec: HeatmapSpec, _ctx: RenderContext): ChartBody {
  return { height: 120, children: [] };
}
