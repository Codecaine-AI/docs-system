"use client";

import type { ComponentManifest } from "../types";

export const manifest: ComponentManifest = {
  name: "chart",
  ownedTypes: ["chart"],
  description:
    "Chart: numbers or dates drawn as a bar, line, scatter, heatmap, timeline, Gantt or quadrant chart from a small JSON spec in the block props. chartType picks the chart and the shape of data.",
  authoring: {
    whenToUse:
      "Use Chart to show one takeaway in numbers or dates. Set chartType to the chart that fits the data, write the takeaway as the one-sentence summary, and name the one focal item that gets the accent color. Use Structured Table for exact values a reader looks up, and Canvas for boxes and wires.",
    example: "Show weekly page saves as a bar chart, with week 6 as the focal bar because autosave shipped that week.",
    docsPath: "10-system-design/40-block-vocabulary/50-flow-and-diagrams/60-chart",
  },
};
