// generated from src/render/DocBlockRenderer.tsx@bec4740a9530132e70ae636780b9d7bd38fe846bd6236ad7116b676eb24bbed6
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema"

// TODO(port:L-MD) MarkdownContent: the react-markdown prop remarkPlugins, such as a plugin or a custom renderer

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

export const UnknownBlockTypeBlock = <M>(h: Html.H<M>, { block }: { block: DocBlock }) => {
  return (
    h.section.class("not-prose my-4 rounded-[var(--radius)] border border-dashed bg-muted/30 p-3").attr("data-doc-block", "unknown").attr("data-block-id", viewAria(block.id)).children(h.div.class("font-display text-[length:var(--ds-font-size-ui-2xs)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro)] text-muted-foreground").children("Unknown block type: ", viewChild(block.type)))
  );
}
