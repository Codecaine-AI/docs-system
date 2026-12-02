// generated from src/client.tsx@31ace98caed08e294717f0bdfcb49bb144d62ac3af5b3af293261f840c940248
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

export const CanvasEmbedUnavailable = <M>(h: Html.H<M>, { title, src }: { title?: string; src?: string }) => {
  return (
    h.div.attr("data-canvas-embed-unavailable", "true").class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground").children(h.div.class("font-medium").children("Canvas embed unavailable"), h.div.class("mt-0.5 text-[length:var(--ds-font-size-ui-xs)]").children(viewChild(title ?? "Interactive canvas"), viewChild(src ? ` (${src})` : ""), " — no canvas renderer is wired into this viewer."))
  );
}

export const SequenceEmbedUnavailable = <M>(h: Html.H<M>, { title, src }: { title?: string; src?: string }) => {
  return (
    h.div.attr("data-sequence-embed-unavailable", "true").class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground").children(h.div.class("font-medium").children("Sequence embed unavailable"), h.div.class("mt-0.5 text-[length:var(--ds-font-size-ui-xs)]").children(viewChild(title ?? "Sequence diagram"), viewChild(src ? ` (${src})` : ""), " — no sequence renderer is wired into this viewer."))
  );
}
