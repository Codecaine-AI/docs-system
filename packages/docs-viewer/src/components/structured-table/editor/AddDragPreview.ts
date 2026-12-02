import type { Html } from "@effect/ui/html";
import { cn } from "../../../ui/cn";
import type { Rect } from "./geometry";
import { ADD_DRAG_COLUMN_STEP_PX, ADD_DRAG_ROW_STEP_PX, type AddDragAxis } from "./add-drag";

const GHOST_SLAB_CLASSES =
  "pointer-events-none absolute z-[var(--ds-z-overlay)] rounded-[var(--radius)] border border-dashed border-[color:var(--docs-editor-accent,#2383e2)] bg-[var(--docs-editor-accent,#2383e2)]/5";

const REMOVAL_REGION_CLASSES =
  "pointer-events-none absolute z-[var(--ds-z-overlay)] rounded-[var(--radius)] border border-dashed border-destructive bg-[var(--destructive,#e03e3e)]/10";

/** The floating "+2 columns" / "−1 row" label text for a live add drag. */
export function addDragLabel(axis: AddDragAxis, net: number): string {
  const magnitude = Math.abs(net);
  const noun = axis === "column" ? "column" : "row";
  return `${net > 0 ? "+" : "−"}${magnitude} ${noun}${magnitude === 1 ? "" : "s"}`;
}

const box = (rect: Rect) => ({
  left: `${rect.left}px`,
  top: `${rect.top}px`,
  width: `${rect.width}px`,
  height: `${rect.height}px`,
});

/**
 * Live preview for an add-bar drag (trackAddDragPress): appending renders
 * `net` ghost column/row slabs after the table edge (dashed accent outline,
 * faint accent fill); removing tints the doomed trailing-empty region; and a
 * small dark count label floats near the pointer. Purely visual overlay
 * furniture — `pointer-events-none`, never editable; nothing here mutates
 * data (the drag commits once on release).
 */
export const AddDragPreview = <M>(
  h: Html.H<M>,
  options: {
    readonly axis: AddDragAxis;
    readonly net: number;
    /** Full table rect in surface coordinates (ghost slabs stack after its right/bottom edge). */
    readonly table: Rect;
    /** Region covering the trailing empty columns/rows marked for removal (net < 0). */
    readonly removalRect: Rect | null;
    /** Label anchor in surface coordinates (offset from the pointer). */
    readonly labelPosition: { readonly left: number; readonly top: number };
  },
) => {
  const { axis, net, table, removalRect, labelPosition } = options;
  if (net === 0) return null;
  const step = axis === "column" ? ADD_DRAG_COLUMN_STEP_PX : ADD_DRAG_ROW_STEP_PX;
  const ghosts = [];
  for (let index = 0; index < net; index++) {
    ghosts.push(
      h.div
        .key(String(index))
        .attr("data-table-add-drag-ghost", "")
        .class(GHOST_SLAB_CLASSES)
        .style(
          box(
            axis === "column"
              ? { left: table.left + table.width + index * step, top: table.top, width: step, height: table.height }
              : { left: table.left, top: table.top + table.height + index * step, width: table.width, height: step },
          ),
        ),
    );
  }
  return h.div.attrs({ contenteditable: "false", "data-table-add-drag-preview": axis }).children(
    ghosts,
    net < 0 && removalRect &&
      h.div.key("removal").attr("data-table-add-drag-removal", "").class(REMOVAL_REGION_CLASSES).style(box(removalRect)),
    h.div
      .key("label")
      .attr("data-table-add-drag-label", "")
      .class(
        cn(
          "pointer-events-none absolute z-[var(--ds-z-popover)] whitespace-nowrap rounded-[var(--radius)] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] shadow-[var(--ds-shadow-glass)]",
          "bg-[color:var(--ds-color-text-ink)] text-[color:var(--ds-color-surface-page)]",
        ),
      )
      .style({ left: `${labelPosition.left}px`, top: `${labelPosition.top}px` })
      .children(addDragLabel(axis, net)),
  );
};
