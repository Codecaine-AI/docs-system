import type { ChartSpec } from "../state";
import type { ChartBody, RenderContext } from "./shared";

type QuadrantSpec = Extract<ChartSpec, { chartType: "quadrant" }>;

/** Draws a quadrant chart. Not built yet: returns no marks. */
export function renderQuadrant(_spec: QuadrantSpec, _ctx: RenderContext): ChartBody {
  return { height: 120, children: [] };
}
