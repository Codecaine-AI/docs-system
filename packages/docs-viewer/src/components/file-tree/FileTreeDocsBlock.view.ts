// generated from src/components/file-tree/FileTreeDocsBlock.tsx@83081cf6b142e1a55a705a8e7e2f32a04bac441df11886ceb4f0d2daa8bfc001
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { relativeFromPath, type FileTreeNode } from "./tree-model"

// TODO(port:V-ATTR) FileTreeRowView: a spread of props onto <div>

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

export const NoteText = <M>(h: Html.H<M>, { note }: { note: string }) => {
  const parts = note.split(/`([^`]+)`/);
  if (parts.length === 1) return [viewChild(note)].flat();
  return (
    [viewChild(parts.map((part, index) =>
        index % 2 === 1 ? h.code.key(String(index)).class("docs-tree__note-code").children(viewChild(part)) : part,
      ))].flat()
  );
}

export const RenamedFrom = <M>(h: Html.H<M>, { node }: { node: FileTreeNode }) => {
  if (node.change !== "renamed" || !node.from) return null;
  return (
    [h.span.class("docs-tree__from").attr("title", viewAttr(node.from)).children(viewChild(relativeFromPath(node.from, node.path))), h.span.class("docs-tree__arrow").attr("aria-hidden", "true").children("→"), h.span.class("docs-tree__sr").children(" renamed to ")]
  );
}
