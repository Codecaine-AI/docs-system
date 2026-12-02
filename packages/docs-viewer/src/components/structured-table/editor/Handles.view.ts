// generated from src/components/structured-table/editor/Handles.tsx@0a7a2796aafa9fe78579426f6251a8070e54357c4891f51944d4c74e4d5c0681
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { cn } from "../../../ui/cn"

// TODO(port:V-VIEW) ColumnHandle: the props type uses ReactMouseEvent from react
// TODO(port:V-VIEW) RowHandle: the props type uses ReactMouseEvent from react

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

export const Dots = <M>(h: Html.H<M>, { vertical = false }: { vertical?: boolean }) => {
  return (
    h.span.attr("aria-hidden", viewAria(true) as Html.Attributes["aria-hidden"]).class(viewAttr(cn("grid gap-0.5", vertical ? "grid-cols-2" : "grid-cols-3"))).children(viewChild(Array.from({ length: 6 }, (_, index) => (
        h.span.key(String(index)).class("h-[2.5px] w-[2.5px] rounded-full bg-current")
      ))))
  );
}
