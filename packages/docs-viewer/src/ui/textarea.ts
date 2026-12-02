import type { Html } from "@effect/ui/html"

import { cn } from "./cn"

/**
 * The textarea of the design system, as a builder: the caller chains its
 * value and its handlers, as in
 * `Textarea(h, { class: "min-h-24" }).value(model.note).on("input", ({ value }) => Message.UpdatedNote({ value }))`.
 * `class` merges over the base classes, as `className` did.
 */
function Textarea<M>(h: Html.H<M>, options: { readonly class?: string | undefined } = {}) {
  return h.textarea
    .attr("data-slot", "textarea")
    .class(cn(
      "placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input field-sizing-content min-h-16 w-full min-w-0 rounded-[var(--radius)] border bg-transparent px-3 py-2 text-[length:var(--ds-font-size-ui-lg)] transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
      "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[length:var(--ds-border-width-focus)]",
      "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
      options.class
    ))
}

export { Textarea }
