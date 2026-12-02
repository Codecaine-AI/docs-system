import type { Html } from "@effect/ui/html";
import { cn } from "../../../ui/cn";
import type { Rect } from "./geometry";
import { HANDLE_ACCENT_BG_CLASS } from "./Handles";
import { paddedRectStyle } from "./SelectionOverlay";
import type { ReorderAxis } from "./reorder-drag";

/**
 * Reorder drop target line: 3px accent rule at a column/row boundary
 * (`gapPosition(offsets, slotIndex)`), spanning the table's full height
 * (column drag) or width (row drag) with a slight 4px overhang on each end.
 * Purely visual — `pointer-events-none`.
 */
export const DropIndicator = <M>(h: Html.H<M>, axis: ReorderAxis, position: number) => {
  const isColumn = axis === "column";
  return h.div
    .attrs({ contenteditable: "false", "data-table-drop-indicator": axis })
    .class(
      cn(
        "pointer-events-none absolute z-3 rounded-full",
        HANDLE_ACCENT_BG_CLASS,
        isColumn ? "-bottom-1 -top-1 w-[var(--ds-border-width-rail)]" : "-left-1 -right-1 h-[var(--ds-border-width-rail)]",
      ),
    )
    .style(isColumn ? { left: `${position - 1.5}px` } : { top: `${position - 1.5}px` });
};

/**
 * Dims the column/row being dragged: a background wash fades the source
 * content to a ~40% feel (the floating DragPreview is the strong visual now),
 * with a faint accent tint on top so the region still reads as "in motion".
 * Expanded by the themed selection padding so it matches the selection
 * outline's footprint. Purely visual — `pointer-events-none`.
 */
export const DragRegionOverlay = <M>(h: Html.H<M>, rect: Rect | null) =>
  rect &&
  h.div
    .attrs({ contenteditable: "false", "data-table-drag-region": "" })
    .class("pointer-events-none absolute z-[var(--ds-z-overlay)] rounded-[var(--radius)]")
    .style(paddedRectStyle(rect))
    .children(
      h.div.key("wash").class("absolute inset-0 bg-background/60"),
      h.div.key("tint").class(cn("absolute inset-0 rounded-[var(--radius)] opacity-10", HANDLE_ACCENT_BG_CLASS)),
    );
