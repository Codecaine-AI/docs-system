// generated from src/components/structured-table/editor/DragPreview.tsx@56199e782b9edc9f943b61ae4aff191dc63e9bec2c97f1cdfbc34410a3c918a4
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cn } from "../../../ui/cn"
import type { ReorderAxis } from "./use-reorder-drag"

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

// React's style rule: a number gets px, except on a unitless property, and an empty value is left out.
const unitless = new Set(["animationIterationCount","aspectRatio","borderImageOutset","borderImageSlice","borderImageWidth","boxFlex","boxFlexGroup","boxOrdinalGroup","columnCount","columns","flex","flexGrow","flexPositive","flexShrink","flexNegative","flexOrder","gridArea","gridRow","gridRowEnd","gridRowSpan","gridRowStart","gridColumn","gridColumnEnd","gridColumnSpan","gridColumnStart","fontWeight","lineClamp","lineHeight","opacity","order","orphans","scale","tabSize","widows","zIndex","zoom","fillOpacity","floodOpacity","stopOpacity","strokeDasharray","strokeDashoffset","strokeMiterlimit","strokeOpacity","strokeWidth"])
const viewStyle = (style: object | null | undefined): Html.Style => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === null || value === undefined || typeof value === "boolean" || value === "") continue
    out[name] = typeof value === "number" && value !== 0 && !unitless.has(name) && !name.startsWith("--")
      ? `${value}px`
      : String(value).trim()
  }
  return out as Html.Style
}

export const DragPreview = <M>(h: Html.H<M>, {
  axis,
  cells,
  position,
  size,
}: {
  axis: ReorderAxis;
  /** Cell texts of the dragged column (header first) or row, in order. */
  cells: string[];
  /** Top-left anchor in surface coordinates (pointer + offset). */
  position: { left: number; top: number };
  /** Measured width (column drag) / height (row drag) of the dragged region. */
  size: { width: number; height: number };
}) => {
  const isColumn = axis === "column";
  return (
    h.div.attr("contenteditable", viewAria(false)).attr("data-table-drag-preview", viewAria(axis)).class(viewAttr(cn(
        "pointer-events-none absolute z-[var(--ds-z-popover)] flex overflow-hidden rounded-[var(--radius)] border bg-background opacity-80 shadow-[var(--ds-shadow-glass)]",
        isColumn ? "flex-col" : "flex-row items-stretch",
      ))).style(viewStyle({
        left: position.left,
        top: position.top,
        ...(isColumn ? { width: size.width } : { height: size.height }),
      })).children(viewChild(cells.map((text, index) => (
        h.div.key(String(index)).class(viewAttr(cn(
            "truncate px-2 py-1 text-[length:var(--ds-font-size-ui-lg)] text-foreground",
            isColumn
              ? index === 0 && "border-b font-medium"
              : "flex max-w-40 items-center border-r last:border-r-0",
          ))).children(viewChild(text || "\u00A0"))
      ))))
  );
}
