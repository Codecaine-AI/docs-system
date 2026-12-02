// generated from src/components/code/CodeShell.tsx@446c1a2bdadaf8a5780dadc156b2b2d320c8df49190545d4312d641cf4a8d4ee
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { CODE_BODY_GRID_CLASSES, CODE_LAYOUT_CLASSES } from "./classes"

// TODO(port:V-CHILD) CodeFamilyTile: the child <Glyph> is not a component declared or imported at the top of the file
// TODO(port:V-CHILD) CodeBlockHeader: the child <CodeCopyButton> is not an E1 view of this file
// TODO(port:V-CHILD) CodeNotesAside: the child <CodeNoteRow> is not an E1 view of this file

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

export const CodeNotesLayout = <M>(h: Html.H<M>, { children }: { children: View.Input<M> }) => {
  return (
    h.div.class(viewAttr(CODE_LAYOUT_CLASSES)).attr("data-code-layout", viewAria(true)).children(viewChild(children))
  );
}

export const CodeNotesBody = <M>(h: Html.H<M>, { children }: { children: View.Input<M> }) => {
  return (
    h.div.class(viewAttr(CODE_BODY_GRID_CLASSES)).attr("data-code-body", viewAria(true)).children(viewChild(children))
  );
}
