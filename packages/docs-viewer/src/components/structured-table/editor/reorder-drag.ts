import { getTargetIndexByDraggingOffset } from "./geometry";

export type ReorderAxis = "column" | "row";

/** Pointer travel below this is a click (opens the handle menu), not a drag. */
export const DRAG_DEAD_ZONE_PX = 10;

/** A live (past-dead-zone) reorder drag. */
export type ActiveReorderDrag = {
  axis: ReorderAxis;
  /** Index being dragged (column index, or body-row index). */
  index: number;
  /** Where `moveColumn`/`moveRow` should land the dragged index on drop. */
  targetIndex: number;
  /** Boundary slot for the drop indicator — feed to `gapPosition(offsets, slotIndex)`. */
  slotIndex: number;
  /** Boundary offsets measured at drag start (surface coordinates). */
  offsets: number[];
  /** Last pointer position in client coordinates (drives the floating drag preview). */
  pointerX: number;
  pointerY: number;
};

/**
 * Pure drop math: maps the dragged block's current start offset to the index
 * `moveColumn`/`moveRow` should receive and the boundary slot the drop
 * indicator sits at. `getTargetIndexByDraggingOffset` returns the index the
 * dragged block will OCCUPY after the move (mutations splice-out then
 * splice-in, so no further adjustment is needed); moving forward the
 * indicator gap is AFTER that block in the pre-move order, hence slot
 * `target + 1`, while moving backward it is at slot `target`.
 */
export function planReorderDrop(
  offsets: ReadonlyArray<number>,
  draggingIndex: number,
  currentOffset: number,
): { targetIndex: number; slotIndex: number } {
  const targetIndex = getTargetIndexByDraggingOffset(offsets, draggingIndex, currentOffset);
  const slotIndex = targetIndex > draggingIndex ? targetIndex + 1 : targetIndex;
  return { targetIndex, slotIndex };
}

/** How a reorder press ended: a click inside the dead zone, a drop on a new index, or nothing to commit. */
export type ReorderOutcome =
  | { readonly kind: "click" }
  | { readonly kind: "drop"; readonly to: number }
  | { readonly kind: "end"; readonly wasActive: boolean };

/**
 * Pointer-tracked reorder for the structured-table handles (NOT HTML5 drag —
 * mirrors the AFFiNE reference's column/row drag). The node view's furniture
 * Mount calls this from a handle's mousedown; listeners on the document then
 * track the pointer. Within the dead zone, mouseup reports a click (open the
 * handle menu); past it the drag activates: offsets are measured once via
 * `measure`, every move re-plans the target via `planReorderDrop`, the body
 * cursor becomes `grabbing`, Escape cancels, and mouseup reports a drop
 * (none when the target equals the origin). Every listener comes off on
 * drop, cancel, and when the returned stop runs.
 */
export function trackReorderPress(press: {
  readonly doc: Document;
  readonly axis: ReorderAxis;
  readonly index: number;
  readonly startX: number;
  readonly startY: number;
  readonly measure: () => number[] | null;
  readonly onMove: (drag: ActiveReorderDrag) => void;
  readonly onEnd: (outcome: ReorderOutcome) => void;
}): () => void {
  const { doc, axis, index, startX, startY } = press;
  const body = doc.body;
  let active = false;
  let offsets: number[] | null = null;
  let targetIndex = index;
  let live = true;

  const teardown = () => {
    if (!live) return false;
    live = false;
    doc.removeEventListener("mousemove", onMouseMove);
    doc.removeEventListener("mouseup", onMouseUp);
    doc.removeEventListener("keydown", onKeyDown, true);
    if (active) body.style.cursor = "";
    return true;
  };

  const onMouseMove = (move: MouseEvent) => {
    const dx = move.clientX - startX;
    const dy = move.clientY - startY;
    if (!active) {
      if (Math.hypot(dx, dy) <= DRAG_DEAD_ZONE_PX) return;
      const measured = press.measure();
      if (!measured || measured.length < index + 2) {
        teardown();
        press.onEnd({ kind: "end", wasActive: false });
        return;
      }
      active = true;
      offsets = measured;
      body.style.cursor = "grabbing";
    }
    if (!offsets) return;
    const delta = axis === "column" ? dx : dy;
    const plan = planReorderDrop(offsets, index, offsets[index]! + delta);
    targetIndex = plan.targetIndex;
    press.onMove({ axis, index, offsets, ...plan, pointerX: move.clientX, pointerY: move.clientY });
  };

  const onMouseUp = () => {
    const wasActive = active;
    if (!teardown()) return;
    if (!wasActive) press.onEnd({ kind: "click" });
    else if (targetIndex !== index) press.onEnd({ kind: "drop", to: targetIndex });
    else press.onEnd({ kind: "end", wasActive: true });
  };

  const onKeyDown = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.stopPropagation();
    const wasActive = active;
    if (teardown()) press.onEnd({ kind: "end", wasActive });
  };

  doc.addEventListener("mousemove", onMouseMove);
  doc.addEventListener("mouseup", onMouseUp);
  doc.addEventListener("keydown", onKeyDown, true);
  return () => void teardown();
}
