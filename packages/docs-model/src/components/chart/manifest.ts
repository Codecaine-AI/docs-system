"use client";

import { BAR_LOOKUP_RULE } from "../../block-choice";
import type { ComponentManifest } from "../types";

export const manifest: ComponentManifest = {
  name: "chart",
  ownedTypes: ["chart"],
  description:
    "Chart: numbers or dates drawn as a bar, line, scatter, heatmap, timeline, Gantt or quadrant chart from a small JSON spec in the block props. chartType picks the chart and the shape of data.",
  authoring: {
    whenToUse:
      `Set chartType, summarize one takeaway and highlight one focal item. ${BAR_LOOKUP_RULE} Use Structured Table for lookup alone and Canvas for boxes and wires.`,
    example: "Show weekly page saves as a bar chart, with week 6 as the focal bar because autosave shipped that week.",
    docsPath: "10-system-design/40-block-vocabulary/70-charts",
  },
};
