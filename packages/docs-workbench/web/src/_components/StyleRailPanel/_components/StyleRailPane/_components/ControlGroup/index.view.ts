// generated from web/src/_components/StyleRailPanel/_components/StyleRailPane/_components/ControlGroup/index.tsx@2a09170a78190122d6d40428e054072722720854e40d9991ef77b195e5f84875
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cn } from "@codecaine-ai/docs-viewer/ui/cn"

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

export type ControlGroupProps<M> = { children: View.Input<M>; className?: string };

export const ControlGroup = <M>(h: Html.H<M>, { children, className }: ControlGroupProps<M>) => {
  return h.div.class(viewAttr(cn("style-rail-control-group", className))).children(viewChild(children));
}
