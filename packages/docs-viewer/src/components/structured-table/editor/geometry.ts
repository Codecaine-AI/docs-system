import { Schema } from "effect";

// Pure geometry and grid coordinates for the structured-table editor. The
// DOM measuring lives in overlay-geometry.ts.

/** A box in surface coordinates (overlay furniture positions against the surface div). */
export const Rect = Schema.Struct({
  left: Schema.Number,
  top: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type Rect = typeof Rect.Type;

/** Row coordinate of the header row in hover/focus positions (body rows are 0-based). */
export const HEADER_ROW = -1;

/** A cell in grid coordinates: `row` is HEADER_ROW for the header row. */
export const CellPosition = Schema.Struct({ row: Schema.Number, col: Schema.Number });
export type CellPosition = typeof CellPosition.Type;

/** How a cell keystroke moves the caret: Tab, Shift-Tab and Enter. */
export type CellNavigation = "next" | "previous" | "down";

/**
 * Focus order is header cells left-to-right, then each body row: Tab/Shift-Tab
 * walk that order (wrapping across rows, no-op at the very ends), Enter drops
 * to the same column one row down. Returns null when the move falls off the
 * grid.
 */
export function resolveNavigation(
  from: CellPosition,
  move: CellNavigation,
  data: { readonly columns: ReadonlyArray<unknown>; readonly rows: ReadonlyArray<unknown> },
): CellPosition | null {
  const lastCol = data.columns.length - 1;
  const lastRow = data.rows.length - 1;
  if (move === "down") {
    return from.row < lastRow ? { row: from.row + 1, col: from.col } : null;
  }
  if (move === "next") {
    if (from.col < lastCol) return { row: from.row, col: from.col + 1 };
    return from.row < lastRow ? { row: from.row + 1, col: 0 } : null;
  }
  if (from.col > 0) return { row: from.row, col: from.col - 1 };
  return from.row > HEADER_ROW ? { row: from.row - 1, col: lastCol } : null;
}

/**
 * The index the dragged block will OCCUPY after the move, from the boundary
 * offsets measured at drag start and the dragged block's current start
 * offset: a forward drag lands after the last block whose center its end
 * passed, a backward drag before the first block whose center its start
 * passed.
 */
export function getTargetIndexByDraggingOffset(
  offsets: ReadonlyArray<number>,
  draggingIndex: number,
  currentOffset: number,
): number {
  const originalStart = offsets[draggingIndex]!;
  const originalSize = offsets[draggingIndex + 1]! - originalStart;
  const currentEnd = currentOffset + originalSize;
  const isForward = currentOffset > originalStart;
  if (isForward) {
    for (let i = offsets.length - 1; i >= draggingIndex + 1; i--) {
      const blockCenter = (offsets[i]! + offsets[i + 1]!) / 2;
      if (currentEnd > blockCenter) return i;
    }
  } else {
    for (let i = 0; i <= draggingIndex - 1; i++) {
      const blockCenter = (offsets[i]! + offsets[i + 1]!) / 2;
      if (currentOffset < blockCenter) return i;
    }
  }
  return draggingIndex;
}

/** The smallest rect holding every rect, or null for none. */
export function unionRect(rects: ReadonlyArray<Rect>): Rect | null {
  if (rects.length === 0) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.left + rect.width);
    bottom = Math.max(bottom, rect.top + rect.height);
  }
  return { left, top, width: right - left, height: bottom - top };
}

/** The boundary offset at a drop slot, clamped to the measured boundaries. */
export function gapPosition(offsets: ReadonlyArray<number>, slotIndex: number): number {
  if (offsets.length === 0) return 0;
  const clamped = Math.min(Math.max(slotIndex, 0), offsets.length - 1);
  return offsets[clamped]!;
}
