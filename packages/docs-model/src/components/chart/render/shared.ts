import type { ChartAxis } from "../state";
import type { SvgNode } from "./svg-node";

/** Rounds a coordinate to 2 decimals, so the markup stays short and stable. */
export function r(value: number): number {
  return Math.round(value * 100) / 100;
}

const NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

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
