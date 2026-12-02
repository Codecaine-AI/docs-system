import type { Html } from "@effect/ui/html";
import type { DocView } from "../../effect-ui/view";
import { cn } from "../../ui/cn";
import { CARD_SHELL_BAR_CLASSES, CARD_SHELL_CLASSES } from "./classes";

/**
 * The shared card frame of the linked-panels family: a rounded bordered
 * card opened by a 12px mono header bar — label left, optional
 * legend right (e.g. "structure ↔ example"). System rule R5 lives in the
 * label slot: only panels whose language varies put a language there.
 *
 * It returns the card's builder with the bar as its first child: chain
 * attributes on it, and its `.children(...)` go after the bar.
 */
export const CardShell = <M>(
  h: Html.H<M>,
  options: {
    /** Left bar text, e.g. "state — StateShapeState" or a language tag. */
    readonly label: DocView<M>;
    /** Optional right bar text, e.g. "structure ↔ example". */
    readonly legend?: DocView<M>;
    readonly class?: string | undefined;
  },
) =>
  h.div
    .attr("data-card-shell", "true")
    .class(cn(CARD_SHELL_CLASSES, options.class))
    .children(
      h.div.attr("data-card-shell-bar", "true").class(CARD_SHELL_BAR_CLASSES).children(
        h.span.attr("data-card-shell-label", "true").class("truncate").children(options.label),
        options.legend != null && options.legend !== "" &&
          h.span.attr("data-card-shell-legend", "true").class("whitespace-nowrap").children(options.legend),
      ),
    );
