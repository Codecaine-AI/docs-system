import type { Html } from "@effect/ui/html";

/** Neutral fallback drawn where a canvas would embed when the host wires no canvas renderer. */
export const CanvasEmbedUnavailable = <M>(
  h: Html.H<M>,
  { title }: { readonly title?: string | undefined; readonly src?: string | undefined },
) =>
  h.div
    .attr("data-canvas-embed-unavailable", "true")
    .class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground")
    .children(title?.trim() ? `Canvas preview unavailable for “${title.trim()}”.` : "Canvas preview unavailable.");

/** Neutral fallback drawn where a sequence diagram would embed when the host wires no sequence renderer. */
export const SequenceEmbedUnavailable = <M>(
  h: Html.H<M>,
  { title }: { readonly title?: string | undefined; readonly src?: string | undefined },
) =>
  h.div
    .attr("data-sequence-embed-unavailable", "true")
    .class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground")
    .children(title?.trim() ? `Sequence preview unavailable for “${title.trim()}”.` : "Sequence preview unavailable.");
