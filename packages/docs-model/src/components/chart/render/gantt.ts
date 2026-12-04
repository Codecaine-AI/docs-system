import type { ChartSpec } from "../state";
import type { ChartBody, RenderContext } from "./shared";

type GanttSpec = Extract<ChartSpec, { chartType: "gantt" }>;

/** Draws a gantt chart. Not built yet: returns no marks. */
export function renderGantt(_spec: GanttSpec, _ctx: RenderContext): ChartBody {
  return { height: 120, children: [] };
}
