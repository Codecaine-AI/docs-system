import type { ThemeTokenDefinition } from "../types";
import { color } from "./color";

export const chart: Record<string, Record<string, ThemeTokenDefinition>> = {
  // Chart (docs-viewer chart/ChartDocsBlock and the docs-model chart
  // renderer): axis ink, muted labels, grid rules, the focal accent and the
  // five-color series roster. The SVG reads each var with its light fallback
  // (chart-render CHART_TOKENS), so static publish keeps the light colors.
  chart: {
    ink: color("--docs-chart-ink"),
    mutedFg: color("--docs-chart-muted"),
    rule: color("--docs-chart-rule"),
    accent: color("--docs-chart-accent"),
    series1: color("--docs-chart-series-1"),
    series2: color("--docs-chart-series-2"),
    series3: color("--docs-chart-series-3"),
    series4: color("--docs-chart-series-4"),
    series5: color("--docs-chart-series-5"),
  },
};
