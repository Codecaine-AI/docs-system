
/** The font stack on the root `<svg>`. */
export const CHART_FONT_FAMILY = "ui-sans-serif, system-ui, sans-serif";

/** Font sizes in viewBox units. */
export const CHART_FONT_SIZE = { tick: 11, label: 11 } as const;

/**
 * Inter advances in units per 1000 em, for printable ASCII (U+0020 to U+007E),
 * at weights 400 and 600, taken from @codecaine-ai/text-measure's table
 * backend. The chart measures with this fixed table, never with the host's
 * active backend: the workbench and PDF switch text-measure to the browser
 * canvas and static publish to HarfBuzz, and a one-unit difference in a label
 * width moved a chart's grid between hosts.
 */
const ADVANCES: Readonly<Record<400 | 600, { readonly ascii: readonly number[]; readonly average: number }>> = {
  400: { ascii: [281, 278, 403, 631, 638, 813, 639, 222, 362, 362, 500, 659, 280, 460, 276, 357, 625, 465, 605, 636, 642, 608, 624, 571, 616, 624, 276, 280, 659, 659, 659, 507, 936, 676, 651, 727, 719, 598, 587, 743, 740, 264, 543, 652, 563, 889, 753, 761, 635, 761, 639, 638, 642, 741, 676, 949, 642, 665, 625, 362, 357, 362, 469, 452, 497, 564, 621, 558, 621, 582, 361, 609, 591, 237, 237, 544, 237, 869, 585, 597, 609, 609, 372, 523, 364, 581, 557, 813, 540, 557, 541, 362, 327, 362, 659], average: 558 },
  600: { ascii: [248, 309, 396, 643, 649, 844, 663, 213, 393, 393, 543, 673, 295, 466, 290, 379, 667, 481, 621, 652, 666, 632, 648, 587, 646, 648, 290, 295, 673, 673, 673, 544, 999, 724, 657, 744, 724, 608, 586, 755, 744, 275, 561, 677, 566, 906, 741, 775, 643, 776, 651, 649, 660, 734, 724, 1007, 690, 705, 653, 393, 379, 393, 481, 468, 497, 575, 630, 577, 630, 593, 377, 625, 613, 261, 261, 569, 261, 898, 610, 608, 625, 625, 397, 549, 380, 608, 576, 837, 563, 576, 562, 393, 358, 393, 673], average: 578 },
};

/** East Asian wide and fullwidth characters, and emoji, take one em. */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const MARK = /\p{M}/u;

/**
 * The SVG paints a system font, and the table measures Inter. System UI fonts
 * run up to a few percent wider than Inter, so widths get this margin.
 */
const SYSTEM_FONT_MARGIN = 1.06;

/** The width of `text` at `size` units, with a margin for the system font. The same on every host. */
export function measureChartText(text: string, size: number = CHART_FONT_SIZE.label, weight = 400): number {
  if (text.length === 0) return 0;
  const table = ADVANCES[weight >= 500 ? 600 : 400];
  let units = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code >= 0x20 && code < 0x7f) units += table.ascii[code - 0x20]!;
    else if (MARK.test(char)) continue;
    else if (WIDE.test(char)) units += 1000;
    else units += table.average;
  }
  return (units / 1000) * size * SYSTEM_FONT_MARGIN;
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
