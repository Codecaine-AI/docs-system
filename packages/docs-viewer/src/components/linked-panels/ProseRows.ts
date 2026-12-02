import type { Html } from "@effect/ui/html";
import { cn } from "../../ui/cn";
import { PROSE_ROWS_CLASSES } from "./classes";

/**
 * Prose note/property stack (system rule R4): rows separate with a
 * hairline divider — prose never zebra-stripes; that belongs to code.
 * Its children are the rows (typically LinkTargets); the divider draws
 * between rows only, never around the stack. It returns the builder: chain
 * attributes and the rows on it.
 */
export const ProseRows = <M>(h: Html.H<M>, options?: { readonly class?: string | undefined }) =>
  h.div.attr("data-prose-rows", "true").class(cn(PROSE_ROWS_CLASSES, options?.class));
