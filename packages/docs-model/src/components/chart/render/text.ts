import { measureWidth } from "@codecaine-ai/text-measure";

/** The font stack on the root `<svg>`. */
export const CHART_FONT_FAMILY = "ui-sans-serif, system-ui, sans-serif";

/** Font sizes in viewBox units. */
export const CHART_FONT_SIZE = { tick: 11, label: 11 } as const;

/**
 * The SVG paints a system font, and text-measure measures Inter. System UI
 * fonts run up to a few percent wider than Inter, so widths get this margin.
 */
const SYSTEM_FONT_MARGIN = 1.06;

/** The width of `text` at `size` units, with a margin for the system font. */
export function measureChartText(text: string, size: number = CHART_FONT_SIZE.label, weight = 400): number {
  if (text.length === 0) return 0;
  return measureWidth(text, { family: "Inter", size, weight }) * SYSTEM_FONT_MARGIN;
}

/** `text` cut with an ellipsis so it fits `maxWidth`, or the text itself when it fits. */
export function truncateChartText(text: string, maxWidth: number, size: number = CHART_FONT_SIZE.label, weight = 400): string {
  if (measureChartText(text, size, weight) <= maxWidth) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${chars.slice(0, mid).join("").trimEnd()}…`;
    if (measureChartText(candidate, size, weight) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return low === 0 ? "…" : `${chars.slice(0, low).join("").trimEnd()}…`;
}
