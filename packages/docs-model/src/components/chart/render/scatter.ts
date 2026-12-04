import type { ChartSpec } from "../state";
import type { ChartBody, RenderContext } from "./shared";

type ScatterSpec = Extract<ChartSpec, { chartType: "scatter" }>;

/** Draws a scatter chart. Not built yet: returns no marks. */
export function renderScatter(_spec: ScatterSpec, _ctx: RenderContext): ChartBody {
  return { height: 120, children: [] };
}
