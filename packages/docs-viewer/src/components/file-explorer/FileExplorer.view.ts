// generated from src/components/file-explorer/FileExplorer.tsx@3b1d1a2d5fc5dba4222ca6339624f6691c1693f552a323c58ba6caf70706728a
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { type FileTreeChange } from "../file-tree/tree-model"
import { TREE_CHANGE_GLYPH } from "../outline-rows/tree-rows"

// TODO(port:V-ATTR) ExplorerRowView: a spread of props onto <div>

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

const LEGEND_ORDER: readonly FileTreeChange[] = ["added", "modified", "renamed", "removed"];

export const ChangeLegend = <M>(h: Html.H<M>, { changes }: { changes: ReadonlySet<FileTreeChange> }) => {
  return (
    h.div.class("docs-explorer__legend").attr("aria-hidden", "true").children(viewChild(LEGEND_ORDER.filter((change) => changes.has(change)).map((change) => (
        h.span.key(String(change)).class("docs-explorer__key").attr("data-change", viewAria(change)).children(h.span.class("docs-explorer__glyph").children(viewChild(TREE_CHANGE_GLYPH[change])), viewChild(change))
      ))))
  );
}
