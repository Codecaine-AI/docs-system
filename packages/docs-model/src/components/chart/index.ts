"use client";

import type { ComponentBundle } from "../types";
import { chartAgentView } from "./agent-view";
import { manifest } from "./manifest";
import { chartState } from "./state";

/** The chart family has no typed actions (rule D7): an agent edits a chart with updateBlock. */
export const chartComponent: ComponentBundle = {
  manifest,
  states: { chart: chartState },
  actions: [],
  agentView: chartAgentView,
};

export { chartAgentView, projectChart } from "./agent-view";
export { readChartSpec } from "./read";
export type { ChartRead } from "./read";
export * from "./state";
