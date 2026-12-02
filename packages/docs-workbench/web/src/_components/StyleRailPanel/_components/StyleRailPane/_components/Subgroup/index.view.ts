// generated from web/src/_components/StyleRailPanel/_components/StyleRailPane/_components/Subgroup/index.tsx@275cd7b61207ad9efc1f9b3b4909883d6f0fbc2783cb6a424e19fe1d9ccbe42d
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { ControlGroup } from "../ControlGroup/index.view.ts"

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

export type SubgroupProps<M> = { label: string; children: View.Input<M> };

export const Subgroup = <M>(h: Html.H<M>, { label, children }: SubgroupProps<M>) => {
  return (
    h.section.class("style-rail-subgroup").children(h.h3.class("style-rail-section-label").children(viewChild(label)), ControlGroup(h, { children: viewChild(children) }))
  );
}
