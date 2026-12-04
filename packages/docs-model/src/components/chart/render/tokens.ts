/**
 * The chart color tokens and their light fallbacks. Every fill and stroke in
 * a chart SVG reads `var(--docs-chart-<name>, <fallback>)`, so a theme sets
 * the CSS variables and a static export still shows the light colors.
 */
export const CHART_TOKENS = {
  ink: "#64748b",
  muted: "#475569",
  rule: "#e2e8f0",
  accent: "#d9572b",
  "series-1": "#3b6fb6",
  "series-2": "#8a6d3b",
  "series-3": "#3f8f6b",
  "series-4": "#8b5fbf",
  "series-5": "#b04a7a",
} as const;

export type ChartToken = keyof typeof CHART_TOKENS;

/** The CSS value for a token, such as `var(--docs-chart-ink, #64748b)`. */
export function chartColor(token: ChartToken): string {
  return `var(--docs-chart-${token}, ${CHART_TOKENS[token]})`;
}

const SERIES_TOKENS = ["series-1", "series-2", "series-3", "series-4", "series-5"] as const;

/** The token for the series at `index` (0-based). Wraps after 5 series. */
export function chartSeriesToken(index: number): ChartToken {
  return SERIES_TOKENS[((index % SERIES_TOKENS.length) + SERIES_TOKENS.length) % SERIES_TOKENS.length]!;
}
