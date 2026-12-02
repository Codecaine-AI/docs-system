import type { Html } from "@effect/ui/html";
import { cn } from "../../../ui/cn";
import type { ReorderAxis } from "./reorder-drag";

/**
 * Floating semi-transparent clone that follows the cursor during a reorder
 * drag (trackReorderPress): a simplified render of the dragged column (vertical
 * stack of its cell texts) or row (horizontal strip), sized from the measured
 * drag-region rect and offset slightly from the pointer. Purely visual
 * overlay furniture — `pointer-events-none`, never editable; the drop
 * indicator line remains the commit affordance.
 */
export const DragPreview = <M>(
  h: Html.H<M>,
  options: {
    readonly axis: ReorderAxis;
    /** Cell texts of the dragged column (header first) or row, in order. */
    readonly cells: ReadonlyArray<string>;
    /** Top-left anchor in surface coordinates (pointer + offset). */
    readonly position: { readonly left: number; readonly top: number };
    /** Measured width (column drag) / height (row drag) of the dragged region. */
    readonly size: { readonly width: number; readonly height: number };
  },
) => {
  const isColumn = options.axis === "column";
  return h.div
    .attrs({ contenteditable: "false", "data-table-drag-preview": options.axis })
    .class(
      cn(
        "pointer-events-none absolute z-[var(--ds-z-popover)] flex overflow-hidden rounded-[var(--radius)] border bg-background opacity-80 shadow-[var(--ds-shadow-glass)]",
        isColumn ? "flex-col" : "flex-row items-stretch",
      ),
    )
    .style({
      left: `${options.position.left}px`,
      top: `${options.position.top}px`,
      ...(isColumn ? { width: `${options.size.width}px` } : { height: `${options.size.height}px` }),
    })
    .children(
      options.cells.map((text, index) =>
        h.div
          .key(String(index))
          .class(
            cn(
              "truncate px-2 py-1 text-[length:var(--ds-font-size-ui-lg)] text-foreground",
              isColumn
                ? index === 0 && "border-b font-medium"
                : "flex max-w-40 items-center border-r last:border-r-0",
            ),
          )
          .children(text || " ")
      ),
    );
};
