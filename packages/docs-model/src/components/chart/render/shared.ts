import type { ChartAxis } from "../state";
import type { SvgNode } from "./svg-node";

/** Rounds a coordinate to 2 decimals, so the markup stays short and stable. */
export function r(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Two decimals, or three significant digits when that shows more: 412.5 stays
 * 412.5, and 0.0003 shows as 0.0003, not 0.
 */
const NUMBER_OPTIONS: Intl.NumberFormatOptions & { roundingPriority: "morePrecision" } = {
  maximumFractionDigits: 2,
  maximumSignificantDigits: 3,
  // ES2023 Intl option, in every engine the chart runs in; this TypeScript lib does not list it yet.
  roundingPriority: "morePrecision",
};
const NUMBER = new Intl.NumberFormat("en-US", NUMBER_OPTIONS);

/** A data value for a label or a tooltip, with the axis unit when the spec has one. */
export function formatValue(value: number, axis?: ChartAxis): string {
  const text = NUMBER.format(value);
  const unit = axis?.unit;
  if (!unit) return text;
  return /^[%°‰]$/.test(unit) ? `${text}${unit}` : `${text} ${unit}`;
}

/** What a renderer needs besides the spec. */
export type RenderContext = { width: number; idPrefix: string };

/** A drawn chart body: its children and the height it needs. */
export type ChartBody = { height: number; children: SvgNode[] };

/**
 * Labels for a set of axis ticks. They start in the formatValue form and gain
 * significant digits until no two ticks share a label, so ticks 1.0001 and
 * 1.0002 never both read 1.
 */
export function formatTicks(values: readonly number[]): string[] {
  let labels = values.map((value) => formatValue(value));
  for (let digits = 4; digits <= 12 && new Set(labels).size < new Set(values).size; digits++) {
    const precise = new Intl.NumberFormat("en-US", { maximumSignificantDigits: digits });
    labels = values.map((value) => precise.format(value));
  }
  return labels;
}
