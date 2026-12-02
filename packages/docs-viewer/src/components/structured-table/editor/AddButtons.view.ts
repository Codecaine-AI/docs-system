// generated from src/components/structured-table/editor/AddButtons.tsx@49d139bedd713d09ffddd681e3ee9817b244c7bc3689ad70e2023b26e56942c3
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { cn } from "../../../ui/cn"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

const TOOLTIP_CLASSES =
  // w-max: the bars are only 16px wide, so an absolutely positioned tooltip
  // would otherwise shrink-to-fit against that containing block.
  "pointer-events-none absolute z-[var(--ds-z-popover)] w-max whitespace-nowrap rounded-[var(--radius)] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] shadow-[var(--ds-shadow-glass)] bg-[color:var(--ds-color-text-ink)] text-[color:var(--ds-color-surface-page)]";

type TooltipLine = { lead: string; rest: string };

export const BarTooltip = <M>(h: Html.H<M>, {
  lines,
  placementClasses,
}: {
  lines: TooltipLine[];
  placementClasses: string;
}) => {
  return (
    h.span.attr("contenteditable", viewAria(false)).attr("data-table-add-tooltip", "").class(viewAttr(cn(TOOLTIP_CLASSES, placementClasses))).children(viewChild(lines.map((line) => (
        h.span.key(String(line.lead)).class("block").children(h.span.class("font-semibold").children(viewChild(line.lead)), viewChild(line.rest))
      ))))
  );
}
