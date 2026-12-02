import type { Html } from "@effect/ui/html"

import { cn } from "./cn"

/**
 * The text input of the design system, as a builder: the caller chains its
 * type, its value and its handlers, as in
 * `Input(h).attr("type", "text").value(model.draft).on("input", ({ value }) => Message.UpdatedDraft({ value }))`.
 * `class` merges over the base classes, as `className` did.
 */
function Input<M>(h: Html.H<M>, options: { readonly class?: string | undefined } = {}) {
  return h.input
    .attr("data-slot", "input")
    .class(cn(
      "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input h-9 w-full min-w-0 rounded-[var(--radius)] border bg-transparent px-3 py-1 text-[length:var(--ds-font-size-ui-lg)] font-sans transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-[length:var(--ds-font-size-ui-lg)] file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
      "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[length:var(--ds-border-width-focus)]",
      "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
      options.class
    ))
}

export { Input }
