// generated from src/components/structured-table/editor/SelectionOverlay.tsx@4261f510e57988ba33fcd688dd2a1f0ac67c9eaffdf93aa739c490197a21b040
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { Rect } from "./geometry"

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

const SELECTION_PAD = "var(--docs-table-selection-pad, 3px)";

export function paddedRectStyle(rect: Rect): CSSProperties {
  return {
    left: `calc(${rect.left}px - ${SELECTION_PAD})`,
    top: `calc(${rect.top}px - ${SELECTION_PAD})`,
    width: `calc(${rect.width}px + 2 * ${SELECTION_PAD})`,
    height: `calc(${rect.height}px + 2 * ${SELECTION_PAD})`,
  };
}

export const SelectionOverlay = <M>(h: Html.H<M>, { rect }: { rect: Rect | null }) => {
  if (!rect) return null;
  return (
    h.div.attr("contenteditable", viewAria(false)).attr("data-table-selection-overlay", "").class("pointer-events-none absolute z-1 rounded-[var(--radius)] border-2 border-[color:var(--docs-editor-accent,#2383e2)]").style(viewStyle(paddedRectStyle(rect)))
  );
}
