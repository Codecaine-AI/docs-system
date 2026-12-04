import type { ChartSpec } from "../state";
import type { ChartBody, RenderContext } from "./shared";

type LineSpec = Extract<ChartSpec, { chartType: "line" }>;

/** Draws a line chart. Not built yet: returns no marks. */
export function renderLine(_spec: LineSpec, _ctx: RenderContext): ChartBody {
  return { height: 120, children: [] };
}
