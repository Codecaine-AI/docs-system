// generated from src/components/outline-rows/OutlineRows.tsx@aa1e90fe033b1a6b2b64beb0a7d4d918ca0a533a94e5ea2acd356e99301d3ff5
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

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

export type OutlineRowsFlavor = "call-stack" | "component";

const LOOP_BRANCH = /^(?:(?:for|while|do)\b|(?:await\s+)?[\w$.]+\.(?:map|flatMap|forEach)\()/;

const LOOP_ICON = <M>(h: Html.H<M>) => ((
  h.svg.attr("viewBox", "0 0 24 24").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("aria-hidden", "true").attr("focusable", "false").children(h.path.attr("d", "M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"), h.path.attr("d", "M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"))
))

export const BranchMark = <M>(h: Html.H<M>, { text, flavor }: { text: string; flavor: OutlineRowsFlavor }) => {
  if (flavor === "call-stack" && LOOP_BRANCH.test(text)) {
    return (
      h.span.class("docs-tree__if docs-tree__loop").attr("data-branch-mark", "loop").children(viewChild(LOOP_ICON(h)), h.span.class("docs-tree__sr").children("loop"))
    );
  }
  return h.span.class("docs-tree__if").attr("data-branch-mark", "condition").children("?");
}
