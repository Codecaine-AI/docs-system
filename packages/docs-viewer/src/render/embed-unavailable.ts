import type { Html } from "@effect/ui/html";

/** Neutral fallback drawn where a canvas would embed when the host wires no canvas renderer. */
export const CanvasEmbedUnavailable = <M>(
  h: Html.H<M>,
  { title, src }: { readonly title?: string | undefined; readonly src?: string | undefined },
) =>
  h.div
    .attr("data-canvas-embed-unavailable", "true")
    .class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground")
    .children(
      h.div.class("font-medium").children("Canvas embed unavailable"),
      h.div.class("mt-0.5 text-[length:var(--ds-font-size-ui-xs)]").children(
        `${title ?? "Interactive canvas"}${src ? ` (${src})` : ""} — no canvas renderer is wired into this viewer.`,
      ),
    );

/** Neutral fallback drawn where a sequence diagram would embed when the host wires no sequence renderer. */
export const SequenceEmbedUnavailable = <M>(
  h: Html.H<M>,
  { title, src }: { readonly title?: string | undefined; readonly src?: string | undefined },
) =>
  h.div
    .attr("data-sequence-embed-unavailable", "true")
    .class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground")
    .children(
      h.div.class("font-medium").children("Sequence embed unavailable"),
      h.div.class("mt-0.5 text-[length:var(--ds-font-size-ui-xs)]").children(
        `${title ?? "Sequence diagram"}${src ? ` (${src})` : ""} — no sequence renderer is wired into this viewer.`,
      ),
    );
