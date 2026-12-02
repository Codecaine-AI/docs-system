// generated from src/components/structured-table/editor/DropIndicator.tsx@9ca90d89fb4b1d00034736b80763d793c5f53500f767ead445b1f81672ea875f
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cn } from "../../../ui/cn"
import type { Rect } from "./geometry"
import { HANDLE_ACCENT_BG_CLASS } from "./Handles"
import { paddedRectStyle } from "./SelectionOverlay"
import type { ReorderAxis } from "./use-reorder-drag"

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

export const DropIndicator = <M>(h: Html.H<M>, { axis, position }: { axis: ReorderAxis; position: number }) => {
  const isColumn = axis === "column";
  return (
    h.div.attr("contenteditable", viewAria(false)).attr("data-table-drop-indicator", viewAria(axis)).class(viewAttr(cn(
        "pointer-events-none absolute z-3 rounded-full",
        HANDLE_ACCENT_BG_CLASS,
        isColumn ? "-bottom-1 -top-1 w-[var(--ds-border-width-rail)]" : "-left-1 -right-1 h-[var(--ds-border-width-rail)]",
      ))).style(viewStyle(isColumn ? { left: position - 1.5 } : { top: position - 1.5 }))
  );
}

export const DragRegionOverlay = <M>(h: Html.H<M>, { rect }: { rect: Rect | null }) => {
  if (!rect) return null;
  return (
    h.div.attr("contenteditable", viewAria(false)).attr("data-table-drag-region", "").class("pointer-events-none absolute z-[var(--ds-z-overlay)] rounded-[var(--radius)]").style(viewStyle(paddedRectStyle(rect))).children(h.div.class("absolute inset-0 bg-background/60"), h.div.class(viewAttr(cn("absolute inset-0 rounded-[var(--radius)] opacity-10", HANDLE_ACCENT_BG_CLASS))))
  );
}
