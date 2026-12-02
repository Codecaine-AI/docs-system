// generated from src/components/structured-table/editor/AddDragPreview.tsx@c095f66ec8dbca3a395be535747b89b2f9e1232c131a32ca46ff60e571690cc1
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cn } from "../../../ui/cn"
import type { Rect } from "./geometry"
import { ADD_DRAG_COLUMN_STEP_PX, ADD_DRAG_ROW_STEP_PX, type AddDragAxis } from "./use-add-drag"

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

const GHOST_SLAB_CLASSES =
  "pointer-events-none absolute z-[var(--ds-z-overlay)] rounded-[var(--radius)] border border-dashed border-[color:var(--docs-editor-accent,#2383e2)] bg-[var(--docs-editor-accent,#2383e2)]/5";

const REMOVAL_REGION_CLASSES =
  "pointer-events-none absolute z-[var(--ds-z-overlay)] rounded-[var(--radius)] border border-dashed border-destructive bg-[var(--destructive,#e03e3e)]/10";

export function addDragLabel(axis: AddDragAxis, net: number): string {
  const magnitude = Math.abs(net);
  const noun = axis === "column" ? "column" : "row";
  return `${net > 0 ? "+" : "−"}${magnitude} ${noun}${magnitude === 1 ? "" : "s"}`;
}

export const AddDragPreview = <M>(h: Html.H<M>, {
  axis,
  net,
  table,
  removalRect,
  labelPosition,
}: {
  axis: AddDragAxis;
  net: number;
  /** Full table rect in surface coordinates (ghost slabs stack after its right/bottom edge). */
  table: Rect;
  /** Region covering the trailing empty columns/rows marked for removal (net < 0). */
  removalRect: Rect | null;
  /** Label anchor in surface coordinates (offset from the pointer). */
  labelPosition: { left: number; top: number };
}) => {
  if (net === 0) return null;
  const step = axis === "column" ? ADD_DRAG_COLUMN_STEP_PX : ADD_DRAG_ROW_STEP_PX;
  return (
    h.div.attr("contenteditable", viewAria(false)).attr("data-table-add-drag-preview", viewAria(axis)).children(viewChild(net > 0 &&
        Array.from({ length: net }, (_, index) => (
          h.div.key(String(index)).attr("data-table-add-drag-ghost", "").class(viewAttr(GHOST_SLAB_CLASSES)).style(viewStyle(axis === "column"
                ? {
                    left: table.left + table.width + index * step,
                    top: table.top,
                    width: step,
                    height: table.height,
                  }
                : {
                    left: table.left,
                    top: table.top + table.height + index * step,
                    width: table.width,
                    height: step,
                  }))
        ))), viewChild(net < 0 && removalRect && (
        h.div.attr("data-table-add-drag-removal", "").class(viewAttr(REMOVAL_REGION_CLASSES)).style(viewStyle({
            left: removalRect.left,
            top: removalRect.top,
            width: removalRect.width,
            height: removalRect.height,
          }))
      )), h.div.attr("data-table-add-drag-label", "").class(viewAttr(cn(
          "pointer-events-none absolute z-[var(--ds-z-popover)] whitespace-nowrap rounded-[var(--radius)] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] shadow-[var(--ds-shadow-glass)]",
          "bg-[color:var(--ds-color-text-ink)] text-[color:var(--ds-color-surface-page)]",
        ))).style(viewStyle({ left: labelPosition.left, top: labelPosition.top })).children(viewChild(addDragLabel(axis, net))))
  );
}
