// generated from src/components/structured-table/editor/FocusNotches.tsx@0dfc763431607cf9868666d711c313b5d3aeb2791b730b59c4c37f5ff103b95b
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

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

export type NotchPoint = { left: number; top: number };

export const FocusNotches = <M>(h: Html.H<M>, {
  columnTick,
  rowTick,
}: {
  columnTick: NotchPoint | null;
  rowTick: NotchPoint | null;
}) => {
  return (
    [viewChild(columnTick && (
        h.div.attr("contenteditable", viewAria(false)).attr("data-table-focus-notch", "column").class("pointer-events-none absolute z-2 h-[var(--ds-border-width-focus)] w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground/50").style(viewStyle({ left: columnTick.left, top: columnTick.top }))
      )), viewChild(rowTick && (
        h.div.attr("contenteditable", viewAria(false)).attr("data-table-focus-notch", "row").class("pointer-events-none absolute z-2 h-4 w-[var(--ds-border-width-focus)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground/50").style(viewStyle({ left: rowTick.left, top: rowTick.top }))
      ))].flat()
  );
}
